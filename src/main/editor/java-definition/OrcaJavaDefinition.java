import com.sun.source.tree.*;
import com.sun.source.util.*;
import java.io.*;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.regex.Pattern;
import javax.lang.model.SourceVersion;
import javax.lang.model.element.Element;
import javax.lang.model.element.Name;
import javax.lang.model.type.TypeKind;
import javax.tools.*;

class OrcaJavaDefinition {
  private static final int SOURCE_LIMIT = 512 * 1024;
  private static final int PACKAGE_ENTRY_LIMIT = 2048;
  private static final Pattern DECLARATION_TOKENS = Pattern.compile(
      "/\\*.*?\\*/|//[^\\r\\n]*|\"(?:\\\\.|[^\"\\\\])*\"|'(?:\\\\.|[^'\\\\])*'"
          + "|\\p{javaJavaIdentifierStart}\\p{javaJavaIdentifierPart}*|[^\\s]",
      Pattern.DOTALL);

  public static void main(String[] args) throws IOException {
    try (var input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
      var root = Path.of(read(input));
      var path = root.resolve(read(input)).normalize();
      int offset = Integer.parseInt(read(input));
      String text = read(input);
      if (!path.startsWith(root) || !directPath(path.getParent()) || Files.isSymbolicLink(path)
          || (Files.exists(path, LinkOption.NOFOLLOW_LINKS) && !directPath(path)) || text.length() > SOURCE_LIMIT
          || offset < 0 || offset > text.length()) {
        return;
      }
      boolean findReferences = args.length > 0 && args[0].equals("references");
      var sources = new LinkedHashMap<Path, SourceFile>();
      var source = new SourceFile(path, null, text);
      sources.put(path, source);
      if (findReferences) {
        String line;
        while ((line = input.readLine()) != null) {
          var candidate = root.resolve(decode(line)).normalize();
          if (!candidate.startsWith(root) || sources.containsKey(candidate)
              || !directPath(candidate) || !Files.isRegularFile(candidate, LinkOption.NOFOLLOW_LINKS)
              || Files.size(candidate) > SOURCE_LIMIT) continue;
          sources.put(candidate, new SourceFile(candidate, null, null));
        }
      }
      var compiler = ToolProvider.getSystemJavaCompiler();
      if (compiler == null) return;
      var diagnostics = new DiagnosticCollector<JavaFileObject>();
      try (var delegate = compiler.getStandardFileManager(diagnostics, Locale.ROOT, StandardCharsets.UTF_8)) {
        delegate.setLocationFromPaths(StandardLocation.CLASS_PATH, List.of());
        delegate.setLocationFromPaths(StandardLocation.SOURCE_PATH, List.of());
        var manager = new WorkspaceSources(delegate);
        var task = (JavacTask) compiler.getTask(null, manager, diagnostics,
            List.of("-proc:none", "-implicit:none"), null, sources.values());
        var units = new ArrayList<CompilationUnitTree>();
        var roots = new LinkedHashSet<Path>();
        for (var unit : task.parse()) {
          units.add(unit);
          roots.addAll(sourceRoots(root, Path.of(unit.getSourceFile().toUri()), unit));
        }
        if (units.isEmpty()) return;
        manager.roots = List.copyOf(roots);
        var unit = units.get(0);
        if (manager.roots.isEmpty()) return;
        try {
          task.analyze();
        } catch (IllegalStateException ignored) {
          return;
        }
        var trees = Trees.instance(task);
        var reference = new ReferenceAtOffset(unit, trees, text, offset);
        reference.scan(unit, null);
        if (reference.found == null || hasAmbiguousReference(diagnostics, source, offset)) return;

        Element element = trees.getElement(reference.found);
        if (element == null || element.asType().getKind() == TypeKind.ERROR) return;
        if (findReferences) {
          printReferences(root, units, sources, trees, element);
          return;
        }
        TreePath declaration = trees.getPath(element);
        if (declaration == null || !declaration.getCompilationUnit().getSourceFile().toUri()
            .getScheme().equals("file")) {
          return;
        }
        var target = Path.of(declaration.getCompilationUnit().getSourceFile().toUri());
        SourceFile destination = target.equals(path) ? source : manager.files.get(target);
        if (destination == null || !target.startsWith(root) || !directPath(target.getParent())) return;
        String destinationText = destination.getCharContent(true).toString();
        int[] span = declarationSpan(trees.getSourcePositions(), declaration, element, destinationText);
        if (span != null) {
          printLocations(root, target, List.of(span[0] + ":" + span[1]), destinationText);
        }
      }
    }
  }

  private static void printLocations(Path root, Path path, List<String> spans, String text) {
    String relative = root.relativize(path).toString().replace(File.separatorChar, '/');
    System.out.println(encode(relative) + "\t" + String.join(",", spans) + "\t" + encode(text));
  }

  private static void printReferences(
      Path root, List<CompilationUnitTree> units, Map<Path, SourceFile> sources, Trees trees,
      Element target) throws IOException {
    int remaining = 128;
    int files = 0;
    int textLength = 0;
    for (var unit : units) {
      var path = Path.of(unit.getSourceFile().toUri());
      var text = sources.get(path).getCharContent(true).toString();
      if (textLength + text.length() > SOURCE_LIMIT) continue;
      var scanner = new SymbolUsages(unit, trees, target, remaining);
      scanner.scan(unit, null);
      if (!scanner.spans.isEmpty()) {
        printLocations(root, path, scanner.spans, text);
        remaining -= scanner.spans.size();
        textLength += text.length();
        if (++files >= 16 || remaining <= 0) return;
      }
    }
  }

  private static final class SymbolUsages extends TreePathScanner<Void, Void> {
    private final CompilationUnitTree unit;
    private final Trees trees;
    private final Element symbol;
    private final int limit;
    private final List<String> spans = new ArrayList<>();

    SymbolUsages(CompilationUnitTree unit, Trees trees, Element symbol, int limit) {
      this.unit = unit;
      this.trees = trees;
      this.symbol = symbol;
      this.limit = limit;
    }

    @Override
    public Void scan(Tree tree, Void unused) {
      return spans.size() < limit ? super.scan(tree, unused) : null;
    }

    private void match(Tree tree, Name name) {
      if (!symbol.getSimpleName().contentEquals(name)
          || !symbol.equals(trees.getElement(getCurrentPath()))) return;
      long end = trees.getSourcePositions().getEndPosition(unit, tree);
      if (end >= name.length()) spans.add((end - name.length()) + ":" + end);
    }

    @Override
    public Void visitIdentifier(IdentifierTree tree, Void unused) {
      match(tree, tree.getName());
      return null;
    }

    @Override
    public Void visitMemberSelect(MemberSelectTree tree, Void unused) {
      match(tree, tree.getIdentifier());
      return super.visitMemberSelect(tree, unused);
    }

    @Override
    public Void visitMemberReference(MemberReferenceTree tree, Void unused) {
      match(tree, tree.getName());
      return super.visitMemberReference(tree, unused);
    }
  }

  private static boolean hasAmbiguousReference(
      DiagnosticCollector<JavaFileObject> diagnostics, JavaFileObject source, int offset) {
    return diagnostics.getDiagnostics().stream().anyMatch(diagnostic ->
        diagnostic.getSource() != null && diagnostic.getSource().toUri().equals(source.toUri())
            && diagnostic.getCode().equals("compiler.err.ref.ambiguous")
            && diagnostic.getStartPosition() <= offset && offset <= diagnostic.getEndPosition());
  }

  private static List<Path> sourceRoots(Path root, Path path, CompilationUnitTree unit) {
    for (Path parent = path.getParent(); parent != null && parent.startsWith(root); parent = parent.getParent()) {
      Path sourceSet = parent.getParent();
      Path src = sourceSet == null ? null : sourceSet.getParent();
      if (src != null && src.startsWith(root) && parent.endsWith("java") && src.endsWith("src")) {
        if (sourceSet.endsWith("main")) return List.of(parent);
        if (sourceSet.endsWith("test")) {
          Path main = src.resolve("main").resolve("java");
          return directPath(main) ? List.of(parent, main) : List.of(parent);
        }
      }
    }
    Path inferred = path.getParent();
    if (unit.getPackageName() != null) {
      String name = unit.getPackageName().toString();
      if (!SourceVersion.isName(name)) return List.of();
      Path packagePath = packagePath(inferred.getFileSystem(), name);
      if (!inferred.endsWith(packagePath)) return List.of();
      for (int i = 0; i < packagePath.getNameCount(); i++) inferred = inferred.getParent();
    }
    return inferred != null && inferred.startsWith(root) ? List.of(inferred) : List.of();
  }

  private static Path packagePath(FileSystem fs, String packageName) {
    return fs.getPath(packageName.replace('.', File.separatorChar));
  }

  private static boolean directPath(Path path) {
    try {
      return path != null && path.equals(path.toRealPath());
    } catch (IOException | SecurityException ignored) {
      return false;
    }
  }

  private static String read(BufferedReader input) throws IOException {
    return decode(input.readLine());
  }

  private static String decode(String line) {
    return new String(Base64.getDecoder().decode(line), StandardCharsets.UTF_8);
  }

  private static String encode(String text) {
    return Base64.getEncoder().encodeToString(text.getBytes(StandardCharsets.UTF_8));
  }

  private static final class SourceFile extends SimpleJavaFileObject {
    private final Path path;
    private final String binaryName;
    private String content;

    SourceFile(Path path, String binaryName, String content) {
      super(path.toUri(), Kind.SOURCE);
      this.path = path;
      this.binaryName = binaryName;
      this.content = content;
    }

    @Override
    public CharSequence getCharContent(boolean ignoreEncodingErrors) throws IOException {
      if (content == null) {
        if (!directPath(path) || !Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) {
          throw new IOException("Source moved");
        }
        try (var input = Files.newInputStream(path, LinkOption.NOFOLLOW_LINKS)) {
          byte[] bytes = input.readNBytes(SOURCE_LIMIT + 1);
          if (bytes.length > SOURCE_LIMIT) throw new IOException("Source is too large");
          content = new String(bytes, StandardCharsets.UTF_8);
          if (content.startsWith("\uFEFF")) content = content.substring(1);
        }
      }
      return content;
    }
  }

  private static final class WorkspaceSources extends ForwardingJavaFileManager<StandardJavaFileManager> {
    private List<Path> roots = List.of();
    private final Map<Path, SourceFile> files = new HashMap<>();

    WorkspaceSources(StandardJavaFileManager delegate) {
      super(delegate);
    }

    @Override
    public Iterable<JavaFileObject> list(
        Location location, String name, Set<JavaFileObject.Kind> kinds, boolean recurse) throws IOException {
      if (location != StandardLocation.SOURCE_PATH) return super.list(location, name, kinds, recurse);
      if (recurse || !kinds.contains(JavaFileObject.Kind.SOURCE) || (!name.isEmpty() && !SourceVersion.isName(name))) {
        return List.of();
      }
      List<JavaFileObject> entries = new ArrayList<>();
      for (Path root : roots) {
        Path directory = root.resolve(packagePath(root.getFileSystem(), name));
        if (!directPath(directory) || !Files.isDirectory(directory, LinkOption.NOFOLLOW_LINKS)) continue;
        try (var members = Files.newDirectoryStream(directory, "*.java")) {
          int count = 0;
          for (Path member : members) {
            if (++count > PACKAGE_ENTRY_LIMIT) return List.of();
            if (!Files.isRegularFile(member, LinkOption.NOFOLLOW_LINKS) || Files.size(member) > SOURCE_LIMIT) continue;
            String fileName = member.getFileName().toString();
            String simple = fileName.substring(0, fileName.length() - ".java".length());
            String binary = name.isEmpty() ? simple : name + "." + simple;
            entries.add(files.computeIfAbsent(member, path -> new SourceFile(path, binary, null)));
          }
        }
      }
      return entries;
    }

    @Override
    public String inferBinaryName(Location location, JavaFileObject file) {
      return file instanceof SourceFile ? ((SourceFile) file).binaryName : super.inferBinaryName(location, file);
    }

    @Override
    public boolean isSameFile(FileObject left, FileObject right) {
      if (left instanceof SourceFile || right instanceof SourceFile) return left.toUri().equals(right.toUri());
      return super.isSameFile(left, right);
    }
  }

  private static final class ReferenceAtOffset extends TreePathScanner<Void, Void> {
    private final CompilationUnitTree unit;
    private final SourcePositions positions;
    private final Trees trees;
    private final String text;
    private final int offset;
    private TreePath found;

    ReferenceAtOffset(CompilationUnitTree unit, Trees trees, String text, int offset) {
      this.unit = unit;
      this.trees = trees;
      this.text = text;
      this.positions = trees.getSourcePositions();
      this.offset = offset;
    }

    @Override
    public Void scan(Tree tree, Void unused) {
      if (tree == null || found != null) return null;
      long start = positions.getStartPosition(unit, tree);
      long end = positions.getEndPosition(unit, tree);
      return start <= offset && (end < 0 || offset <= end) ? super.scan(tree, unused) : null;
    }

    private void matchDeclaration() {
      var declaration = getCurrentPath();
      var element = trees.getElement(declaration);
      var span = element == null ? null : declarationSpan(positions, declaration, element, text);
      if (span != null && span[0] <= offset && offset <= span[1]) found = declaration;
    }

    @Override
    public Void visitClass(ClassTree tree, Void unused) {
      matchDeclaration();
      return super.visitClass(tree, unused);
    }

    @Override
    public Void visitMethod(MethodTree tree, Void unused) {
      matchDeclaration();
      return super.visitMethod(tree, unused);
    }

    @Override
    public Void visitVariable(VariableTree tree, Void unused) {
      matchDeclaration();
      return super.visitVariable(tree, unused);
    }

    private void match(Tree tree, int nameLength) {
      long end = positions.getEndPosition(unit, tree);
      if (end >= 0 && end - nameLength <= offset && offset <= end) found = getCurrentPath();
    }

    @Override
    public Void visitIdentifier(IdentifierTree tree, Void unused) {
      match(tree, tree.getName().length());
      return null;
    }

    @Override
    public Void visitMemberSelect(MemberSelectTree tree, Void unused) {
      match(tree, tree.getIdentifier().length());
      return super.visitMemberSelect(tree, unused);
    }

    @Override
    public Void visitMemberReference(MemberReferenceTree tree, Void unused) {
      match(tree, tree.getName().length());
      return super.visitMemberReference(tree, unused);
    }
  }

  private static int[] declarationSpan(SourcePositions positions, TreePath path, Element element, String text) {
    CompilationUnitTree unit = path.getCompilationUnit();
    Tree tree = path.getLeaf();
    long start = positions.getStartPosition(unit, tree);
    long end = positions.getEndPosition(unit, tree);
    if (start < 0 || end <= start || end > text.length()) return null;
    String name = element.getSimpleName().toString();
    if (tree instanceof ClassTree) {
      start = Math.max(start, positions.getEndPosition(unit, ((ClassTree) tree).getModifiers()));
    } else if (tree instanceof MethodTree) {
      var function = (MethodTree) tree;
      if (function.getReturnType() != null) {
        start = Math.max(start, positions.getEndPosition(unit, function.getReturnType()));
      } else {
        name = element.getEnclosingElement().getSimpleName().toString();
        start = Math.max(start, positions.getEndPosition(unit, function.getModifiers()));
      }
    } else if (tree instanceof VariableTree) {
      var variable = (VariableTree) tree;
      // Enum constants and var declarations can have inferred types with no source span.
      if (variable.getType() != null) {
        start = Math.max(start, positions.getEndPosition(unit, variable.getType()));
      }
    }
    if (start >= end) return null;
    var tokens = DECLARATION_TOKENS.matcher(text).region((int) start, (int) end);
    while (tokens.find()) {
      if (tokens.group().equals(name)) return new int[] {tokens.start(), tokens.end()};
    }
    return null;
  }
}
