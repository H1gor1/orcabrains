import { ListFilter } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'

export function QuickOpenFileTypeFilter({
  extensions,
  excluded,
  onToggle,
  onReset
}: {
  extensions: readonly string[]
  excluded: ReadonlySet<string>
  onToggle: (extension: string) => void
  onReset: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={excluded.size ? 'secondary' : 'ghost'}
          size="xs"
          disabled={extensions.length === 0}
        >
          <ListFilter />
          {t('quickOpen.fileTypes', 'File types')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onReset} disabled={excluded.size === 0}>
          {t('quickOpen.resetFileTypes', 'Reset file types')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {extensions.map((extension) => (
          <DropdownMenuCheckboxItem
            key={extension}
            checked={!excluded.has(extension)}
            onCheckedChange={() => onToggle(extension)}
            onSelect={(event) => event.preventDefault()}
          >
            {extension ? `.${extension}` : t('quickOpen.noExtension', 'No extension')}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
