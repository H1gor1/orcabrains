import { useId } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import type { JavaLaunchDraft } from './java-launch-configuration'

export function JavaLaunchFields({
  draft,
  onChange,
  disabled = false,
  showJavaHome = true
}: {
  draft: JavaLaunchDraft
  onChange: (draft: JavaLaunchDraft) => void
  disabled?: boolean
  showJavaHome?: boolean
}): React.JSX.Element {
  const id = useId()
  const t = useTranslate()
  const jarMode = draft.mode === 'jar'
  const entry = jarMode ? 'jar' : 'mainClass'
  const listFields = [
    ...(jarMode
      ? []
      : [
          {
            key: 'classpath' as const,
            label: t('ide.debug.java.classpath', 'Classpath'),
            placeholder: t('ide.debug.java.classpathExample', 'target/classes'),
            hint: t(
              'ide.debug.java.classpathHint',
              'One compiled classes directory or dependency JAR per line. Relative paths start at the working directory.'
            )
          }
        ]),
    {
      key: 'sourceRoots' as const,
      label: t('ide.debug.java.sourceRoots', 'Source roots'),
      placeholder: t('ide.debug.java.sourceRootsExample', 'src/main/java'),
      hint: t(
        'ide.debug.java.sourceRootsHint',
        'One source directory per line, relative to the working directory. Used to locate Java source files.'
      )
    },
    {
      key: 'vmArgs' as const,
      label: t('ide.debug.java.vmArgs', 'VM options'),
      placeholder: t('ide.debug.java.vmArgsExample', '-Xmx512m'),
      hint: ''
    },
    {
      key: 'args' as const,
      label: t('ide.debug.java.args', 'Program arguments'),
      placeholder: '',
      hint: ''
    }
  ]
  return (
    <>
      <div className="space-y-1">
        <Label htmlFor={`${id}-mode`} variant="settings">
          {t('ide.debug.java.launchMode', 'Launch target')}
        </Label>
        <Select
          value={draft.mode}
          disabled={disabled}
          onValueChange={(value) =>
            onChange({ ...draft, mode: value === 'jar' ? 'jar' : 'mainClass' })
          }
        >
          <SelectTrigger id={`${id}-mode`} size="xs" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="mainClass">{t('ide.debug.java.mainClass', 'Main class')}</SelectItem>
            <SelectItem value="jar">{t('ide.debug.java.jar', 'Executable JAR')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-entry`} variant="settings">
          {jarMode
            ? t('ide.debug.java.jarPath', 'JAR path')
            : t('ide.debug.java.qualifiedMainClass', 'Fully qualified main class')}
        </Label>
        <Input
          id={`${id}-entry`}
          density="compact"
          variant="code"
          disabled={disabled}
          required
          value={draft[entry]}
          placeholder={
            jarMode
              ? t('ide.debug.java.jarExample', 'target/app.jar')
              : t('ide.debug.java.mainClassExample', 'com.example.Main')
          }
          aria-describedby={jarMode ? `${id}-jar-hint` : undefined}
          onChange={(event) => onChange({ ...draft, [entry]: event.target.value })}
        />
        {jarMode && (
          <p id={`${id}-jar-hint`} className="text-xs text-muted-foreground">
            {t(
              'ide.debug.java.jarHint',
              'Path to a built executable JAR, such as a Spring Boot JAR, relative to the working directory.'
            )}
          </p>
        )}
      </div>
      {listFields.map(({ key, label, placeholder, hint }) => (
        <div key={key} className="space-y-1">
          <Label htmlFor={`${id}-${key}`} variant="settings">
            {label}
          </Label>
          <Textarea
            id={`${id}-${key}`}
            rows={2}
            variant="code"
            className="min-h-0"
            placeholder={placeholder}
            disabled={disabled}
            required={key === 'classpath'}
            aria-describedby={`${id}-${key}-hint`}
            value={draft[key]}
            onChange={(event) => onChange({ ...draft, [key]: event.target.value })}
          />
          <p id={`${id}-${key}-hint`} className="text-xs text-muted-foreground">
            {hint || t('ide.debug.java.oneArgumentPerLine', 'One argument per line.')}
          </p>
        </div>
      ))}
      {showJavaHome && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-javaHome`} variant="settings">
            {t('ide.debug.java.jdkHome', 'JDK home (optional)')}
          </Label>
          <Input
            id={`${id}-javaHome`}
            density="compact"
            variant="code"
            disabled={disabled}
            value={draft.javaHome}
            aria-describedby={`${id}-javaHome-hint`}
            onChange={(event) => onChange({ ...draft, javaHome: event.target.value })}
          />
          <p id={`${id}-javaHome-hint`} className="text-xs text-muted-foreground">
            {t(
              'ide.debug.java.jdkHomeHint',
              'Enter an absolute JDK path or leave blank to use JAVA_HOME or PATH.'
            )}
          </p>
        </div>
      )}
    </>
  )
}
