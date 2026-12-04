import com.sun.jdi.*;
import com.sun.jdi.connect.Connector;
import com.sun.jdi.connect.ListeningConnector;
import com.sun.jdi.event.*;
import com.sun.jdi.request.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

class OrcaJavaDebugger {
    private record Breakpoint(Path file, int line) {}

    private record Launch(Path root, Path cwd, String java, String mainClass, String jar, List<String> classpath,
                          List<Path> sourceRoots, List<String> vmArgs, List<String> args,
                          boolean maven, Map<String, String> environment, List<Breakpoint> breakpoints) {
        static Launch read(BufferedReader input) throws IOException {
            Path root = Path.of(field(input));
            Path cwd = Path.of(field(input));
            String java = field(input);
            String mainClass = field(input);
            String jar = field(input);
            List<String> classpath = fields(input);
            List<Path> sourceRoots = fields(input).stream().map(Path::of).toList();
            List<String> vmArgs = fields(input);
            List<String> args = fields(input);
            boolean maven = field(input).equals("maven");
            int environmentSize = Integer.parseInt(field(input));
            Map<String, String> environment = new HashMap<>();
            for (int index = 0; index < environmentSize; index++) {
                environment.put(field(input), field(input));
            }
            List<Breakpoint> breakpoints = new ArrayList<>();
            int count = Integer.parseInt(field(input));
            for (int index = 0; index < count; index++) {
                breakpoints.add(new Breakpoint(Path.of(field(input)), Integer.parseInt(field(input))));
            }
            return new Launch(root, cwd, java, mainClass, jar, classpath, sourceRoots, vmArgs, args,
                maven, environment, breakpoints);
        }

        private static List<String> fields(BufferedReader input) throws IOException {
            List<String> values = new ArrayList<>();
            int count = Integer.parseInt(field(input));
            for (int index = 0; index < count; index++) {
                values.add(field(input));
            }
            return values;
        }

        private static String field(BufferedReader input) throws IOException {
            String line = input.readLine();
            if (line == null) {
                throw new EOFException("The Java launch configuration is incomplete.");
            }
            return new String(Base64.getDecoder().decode(line), StandardCharsets.UTF_8);
        }

        ProcessBuilder process(String address) {
            List<String> command = new ArrayList<>();
            command.add(java);
            command.add("-agentlib:jdwp=transport=dt_socket,server=n,suspend=y,address=" + address);
            command.addAll(vmArgs);
            if (jar.isEmpty()) {
                command.add("-cp");
                command.add(String.join(File.pathSeparator, classpath));
                command.add(mainClass);
            } else {
                command.add("-jar");
                command.add(jar);
            }
            command.addAll(args);
            ProcessBuilder builder = new ProcessBuilder(command).directory(cwd.toFile());
            builder.environment().putAll(environment);
            return builder;
        }
    }

    private record Suspension(ThreadReference thread, Runnable resume) {}

    private final Launch launch;
    private final Map<String, List<Breakpoint>> breakpointsBySourceName = new HashMap<>();
    private final Set<ReferenceType> registeredTypes = new HashSet<>();
    private final List<EventRequest> breakpointRequests = new ArrayList<>();
    private List<Breakpoint> breakpoints;
    private boolean breakpointsInitialized;
    private final LinkedBlockingQueue<String> commands = new LinkedBlockingQueue<>();
    private Process target;
    private boolean stopped;
    private VirtualMachine vm;
    private Suspension suspension;
    private StepRequest step;

    private OrcaJavaDebugger(Launch launch) {
        this.launch = launch;
        setBreakpointSources(launch.breakpoints());
    }

    private void setBreakpointSources(List<Breakpoint> breakpoints) {
        this.breakpoints = breakpoints;
        breakpointsBySourceName.clear();
        for (Breakpoint breakpoint : breakpoints) {
            breakpointsBySourceName.computeIfAbsent(breakpoint.file().getFileName().toString(),
                name -> new ArrayList<>()).add(breakpoint);
        }
    }

    public static void main(String[] args) {
        try {
            releaseSource(args);
            BufferedReader input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
            OrcaJavaDebugger debugger = new OrcaJavaDebugger(Launch.read(input));
            Runtime.getRuntime().addShutdownHook(new Thread(debugger::stop));
            daemon(() -> debugger.readCommands(input));
            debugger.run();
        } catch (Exception error) {
            send("failed", encode(errorMessage(error)));
        }
    }

    private static void releaseSource(String[] args) {
        if (args.length != 1 || !args[0].matches("orca-java-debug-[a-zA-Z0-9]+")) {
            return;
        }
        // Source mode has compiled the sidecar in memory, so clean up even if the desktop exits.
        Path dir = Path.of(args[0]);
        try {
            Files.deleteIfExists(dir.resolve("OrcaJavaDebugger.java"));
            Files.deleteIfExists(dir);
        } catch (IOException ignored) {
            // The desktop also cleans up on launcher exit.
        }
    }

    private void run() throws Exception {
        ListeningConnector listener = Bootstrap.virtualMachineManager().listeningConnectors().stream()
            .filter(connector -> connector.transport().name().equals("dt_socket"))
            .findFirst().orElseThrow(() -> new IOException("This JDK has no JDWP socket transport."));
        Map<String, Connector.Argument> options = listener.defaultArguments();
        options.get("localAddress").setValue("127.0.0.1");
        options.get("port").setValue("0");
        options.get("timeout").setValue(launch.maven() ? "120000" : "8000");

        String address = listener.startListening(options);
        String port = address.substring(address.lastIndexOf(':') + 1);
        if (launch.maven()) {
            send("listen", port);
            connect(listener, options);
            watchEvents();
            return;
        }
        Process child = startTarget(launch.process("127.0.0.1:" + port));
        if (child == null) {
            listener.stopListening(options);
            return;
        }
        Thread stdout = forward(child.getInputStream(), "stdout");
        Thread stderr = forward(child.getErrorStream(), "stderr");
        try {
            child.getOutputStream().close();
            connect(listener, options);
            watchEvents();
            if (!child.waitFor(3, TimeUnit.SECONDS)) {
                throw new IOException("The Java debugger disconnected while the program was still running.");
            }
        } catch (Exception error) {
            if (!isStopped()) {
                send("failed", encode(errorMessage(error)));
            }
            stop();
        } finally {
            if (child.waitFor(1, TimeUnit.SECONDS)) {
                stdout.join(500);
                stderr.join(500);
                send("exit", Integer.toString(child.exitValue()));
            }
        }
    }

    private void connect(ListeningConnector listener, Map<String, Connector.Argument> options) throws Exception {
        try {
            vm = listener.accept(options);
        } catch (IOException error) {
            throw new IOException("The Java program could not connect to the debugger. Check the launch output.", error);
        } finally {
            listener.stopListening(options);
        }
    }

    private synchronized Process startTarget(ProcessBuilder builder) throws IOException {
        if (!stopped) {
            target = builder.start();
        }
        return target;
    }

    private synchronized boolean isStopped() {
        return stopped;
    }

    private synchronized void stop() {
        stopped = true;
        if (target != null && target.isAlive()) {
            target.destroyForcibly();
        }
    }

    private void readCommands(BufferedReader input) {
        try {
            String command;
            while ((command = input.readLine()) != null) {
                commands.add(command);
            }
        } catch (IOException ignored) {
            // A closed command pipe also ends the session.
        } finally {
            stop();
        }
    }

    private void watchEvents() throws InterruptedException {
        try {
            while (!isStopped()) {
                if (suspension != null) {
                    handleCommand(commands.poll(75, TimeUnit.MILLISECONDS));
                } else {
                    handleCommand(commands.poll());
                    if (suspension == null) {
                        handleEvents(vm.eventQueue().remove(75));
                    }
                }
            }
        } catch (VMDisconnectedException ignored) {
            // The process exit supplies the final status and exit code.
        }
    }

    private void handleEvents(EventSet events) {
        if (events == null) {
            return;
        }
        ThreadReference thread = null;
        for (Event event : events) {
            if (event instanceof VMStartEvent) {
                initializeBreakpoints();
                send("running");
            } else if (event instanceof ClassPrepareEvent prepared) {
                installBreakpoints(prepared.referenceType());
            } else if (event instanceof BreakpointEvent point) {
                if (point.request().isEnabled()) {
                    thread = point.thread();
                }
            } else if (event instanceof StepEvent stepped) {
                thread = stepped.thread();
            } else if (event instanceof VMDisconnectEvent) {
                throw new VMDisconnectedException();
            }
        }
        if (thread == null) {
            events.resume();
        } else {
            setSuspension(thread, events::resume);
        }
    }

    private void initializeBreakpoints() {
        breakpointsInitialized = true;
        if (breakpointsBySourceName.isEmpty()) {
            return;
        }
        EventRequestManager requests = vm.eventRequestManager();
        if (vm.canUseSourceNameFilters()) {
            for (String name : breakpointsBySourceName.keySet()) {
                ClassPrepareRequest prepare = requests.createClassPrepareRequest();
                prepare.addSourceNameFilter(name);
                prepare.enable();
                breakpointRequests.add(prepare);
            }
        } else {
            ClassPrepareRequest prepare = requests.createClassPrepareRequest();
            prepare.enable();
            breakpointRequests.add(prepare);
        }
        for (ReferenceType type : vm.allClasses()) {
            if (type.isPrepared()) {
                installBreakpoints(type);
            }
        }
    }

    private void installBreakpoints(ReferenceType type) {
        try {
            List<Breakpoint> points = breakpointsBySourceName.get(type.sourceName());
            if (points == null || !registeredTypes.add(type)) {
                return;
            }
            Set<Location> installed = new HashSet<>();
            for (Breakpoint point : points) {
                for (Location location : type.locationsOfLine(point.line())) {
                    if (point.file().equals(sourceFile(location)) && installed.add(location)) {
                        BreakpointRequest request = vm.eventRequestManager().createBreakpointRequest(location);
                        request.setSuspendPolicy(EventRequest.SUSPEND_ALL);
                        request.enable();
                        breakpointRequests.add(request);
                    }
                }
            }
        } catch (AbsentInformationException ignored) {
            // A class can omit source or line information.
        }
    }

    private Path sourceFile(Location location) {
        try {
            Path relative = Path.of(location.sourcePath());
            if (relative.isAbsolute()) {
                return null;
            }
            for (Path root : launch.sourceRoots()) {
                Path candidate = root.resolve(relative).normalize();
                if (candidate.startsWith(root) && Files.isRegularFile(candidate)) {
                    Path real = candidate.toRealPath();
                    if (real.startsWith(launch.root())) {
                        return real;
                    }
                }
            }
        } catch (AbsentInformationException | IOException | InvalidPathException ignored) {
            // Dependency frames may not have workspace sources.
        }
        return null;
    }

    private void handleCommand(String command) {
        if (command == null) {
            return;
        }
        if (command.equals("breakpoints") || command.startsWith("breakpoints\t")) {
            updateBreakpoints(command);
            return;
        }
        try {
            switch (command) {
                case "pause" -> pause();
                case "resume" -> resume(null);
                case "stepOver" -> resume(StepRequest.STEP_OVER);
                case "stepInto" -> resume(StepRequest.STEP_INTO);
                case "stepOut" -> resume(StepRequest.STEP_OUT);
                default -> throw new IllegalArgumentException("Unknown Java debugger command.");
            }
            send("ok");
        } catch (IllegalArgumentException | IllegalStateException | IncompatibleThreadStateException error) {
            send("rejected", encode(errorMessage(error)));
        }
    }

    private void updateBreakpoints(String command) {
        String[] fields = command.split("\t");
        List<Breakpoint> points = new ArrayList<>();
        for (int i = 1; i < fields.length; i += 2) {
            String path = new String(Base64.getDecoder().decode(fields[i]), StandardCharsets.UTF_8);
            points.add(new Breakpoint(Path.of(path), Integer.parseInt(fields[i + 1])));
        }
        if (breakpoints.equals(points)) {
            return;
        }
        setBreakpointSources(points);
        if (!breakpointsInitialized) {
            return;
        }
        vm.suspend();
        try {
            vm.eventRequestManager().deleteEventRequests(breakpointRequests);
            breakpointRequests.clear();
            registeredTypes.clear();
            initializeBreakpoints();
        } finally {
            vm.resume();
        }
    }

    private void pause() throws IncompatibleThreadStateException {
        if (suspension != null) {
            throw new IllegalStateException("The Java program is already paused.");
        }
        vm.suspend();
        boolean paused = false;
        try {
            List<ThreadReference> threads = new ArrayList<>(vm.allThreads());
            threads.sort(Comparator.comparing(thread -> !thread.name().equals("main")));
            ThreadReference selected = null;
            for (ThreadReference thread : threads) {
                if (thread.frameCount() == 0) {
                    continue;
                }
                if (selected == null) {
                    selected = thread;
                }
                if (sourceFile(thread.frame(0).location()) != null) {
                    selected = thread;
                    break;
                }
            }
            if (selected == null) {
                throw new IllegalStateException("The Java program has no inspectable threads.");
            }
            setSuspension(selected, vm::resume);
            paused = true;
        } finally {
            if (!paused) {
                vm.resume();
            }
        }
    }

    private void resume(Integer depth) {
        if (suspension == null) {
            throw new IllegalStateException("The Java program is not paused.");
        }
        if (depth != null) {
            step = vm.eventRequestManager().createStepRequest(suspension.thread(), StepRequest.STEP_LINE, depth);
            if (depth == StepRequest.STEP_INTO) {
                for (String pattern : List.of("java.*", "javax.*", "sun.*", "com.sun.*", "jdk.*")) {
                    step.addClassExclusionFilter(pattern);
                }
            }
            step.setSuspendPolicy(EventRequest.SUSPEND_ALL);
            step.addCountFilter(1);
            step.enable();
        }
        suspension.resume().run();
        suspension = null;
        send("running");
    }

    private void setSuspension(ThreadReference thread, Runnable resume) {
        if (step != null) {
            vm.eventRequestManager().deleteEventRequest(step);
            step = null;
        }
        suspension = new Suspension(thread, resume);
        try {
            List<StackFrame> frames = thread.frames(0, Math.min(thread.frameCount(), 32));
            for (StackFrame frame : frames) {
                Location location = frame.location();
                int line = location.lineNumber();
                Path source = line < 1 ? null : sourceFile(location);
                String file = source == null ? "" : launch.root().relativize(source).toString().replace(File.separatorChar, '/');
                send("frame", encode(location.declaringType().name() + "." + location.method().name()),
                     encode(file), Integer.toString(Math.max(1, line)));
            }
            if (!frames.isEmpty()) {
                writeLocals(frames.get(0));
            }
        } catch (IncompatibleThreadStateException ignored) {
            // Some manually suspended threads cannot expose stack frames.
        }
        send("paused");
    }

    private static void writeLocals(StackFrame frame) {
        try {
            List<LocalVariable> locals = frame.visibleVariables();
            locals = locals.subList(0, Math.min(locals.size(), 40));
            Map<LocalVariable, Value> values = frame.getValues(locals);
            for (LocalVariable local : locals) {
                send("local", encode(local.name()), encode(preview(values.get(local))));
            }
        } catch (AbsentInformationException ignored) {
            // Compile the target with javac -g to include the local-variable table.
        }
    }

    private static String preview(Value value) {
        if (value instanceof StringReference text) {
            String content = text.value();
            return "\"" + content.substring(0, Math.min(content.length(), 500)) + "\"";
        }
        if (value instanceof ArrayReference array) {
            return array.referenceType().name() + " (length " + array.length() + ")";
        }
        if (value instanceof ObjectReference object) {
            return object.referenceType().name() + "@" + object.uniqueID();
        }
        return String.valueOf(value);
    }

    private static Thread forward(InputStream stream, String event) {
        return daemon(() -> {
            try (stream) {
                byte[] bytes = new byte[8192];
                int length;
                while ((length = stream.read(bytes)) != -1) {
                    send(event, Base64.getEncoder().encodeToString(Arrays.copyOf(bytes, length)));
                }
            } catch (IOException ignored) {
                // Stopping the target can close its output pipes.
            }
        });
    }

    private static Thread daemon(Runnable action) {
        Thread thread = new Thread(action);
        thread.setDaemon(true);
        thread.start();
        return thread;
    }

    private static String errorMessage(Exception error) {
        return error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage();
    }

    private static String encode(String value) {
        return Base64.getEncoder().encodeToString(value.getBytes(StandardCharsets.UTF_8));
    }

    private static void send(String event, String... fields) {
        System.out.println(fields.length == 0 ? event : event + "\t" + String.join("\t", fields));
    }
}
