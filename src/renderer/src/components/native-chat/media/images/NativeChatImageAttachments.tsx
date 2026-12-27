import { useContext, useRef, useState } from 'react'
import { cn } from '../../../../lib/class-names'
import { useTranslate } from '../../../../i18n/use-translate'
import { basename } from '../../../../lib/path'
import type { NativeChatBlock } from '../../../../../../shared/native-chat/native-chat-types'
import { PanZoomImageDialog } from '../../../editor/document-images/PanZoomImageDialog'
import type { RuntimeFileOperationArgs } from '../../../../runtime/files/runtime-file-client-types'
import { copyableNativeChatImageSrc, keepPreviewOpenForChatMenu } from './native-chat-image-copy'
import { isNativeChatPastedImagePath } from '../../../../../../shared/native-chat/attachments/native-chat-image-label'
import { nativeChatImageLabel } from './native-chat-image-label'
import {
  NativeChatGalleryMessageContext,
  useNativeChatGalleryRecord,
  type NativeChatGalleryImage
} from './gallery/native-chat-image-gallery-context'
import {
  classifyRemoteImageRefBlock,
  isApprovedRemoteChatImageUrl
} from '../../../../../../shared/native-chat/media/remote-chat-image-url'
import { NativeChatImageTile } from './NativeChatImageTile'
import {
  ImageLabelChip,
  renderableImageSource,
  TRANSCRIPT_IMAGE_ACCESS,
  transcriptImageIdentity,
  transcriptImageLocalRawSrc,
  useTranscriptImageSrc,
  type ImageRef
} from './transcript-image-source'

export { NativeChatImageTile }

/** The pan-and-zoom viewer over a message's images: previous and next step through them. */
export function NativeChatImageViewer({
  blocks,
  index,
  onIndexChange,
  runtimeContext
}: {
  blocks: readonly ImageRef[]
  /** The image shown; null when closed. */
  index: number | null
  onIndexChange: (index: number | null) => void
  runtimeContext: RuntimeFileOperationArgs | null | undefined
}): React.JSX.Element {
  const block = index === null ? undefined : blocks[index]
  const read = useTranscriptImageSrc(block, runtimeContext, block !== undefined)
  // The read keeps the last image's source until the next one's loads: never show it under this name.
  const [left, setLeft] = useState<{ index: number; src: string | undefined } | null>(null)
  const displaySrc =
    left?.index === index && left.src === read.displaySrc ? undefined : read.displaySrc
  const label = block ? nativeChatImageLabel(block) : ''
  const step = (by: number) => {
    if (index === null || blocks.length < 2) {
      return undefined
    }
    const to = index + by
    return to < 0 || to >= blocks.length
      ? null
      : () => {
          setLeft({ index: to, src: read.displaySrc })
          onIndexChange(to)
        }
  }
  return (
    <PanZoomImageDialog
      open={block !== undefined}
      onOpenChange={(open) => !open && onIndexChange(null)}
      src={displaySrc}
      title={label}
      showTitle
      onPrevious={step(-1)}
      onNext={step(1)}
      onInteractOutside={keepPreviewOpenForChatMenu}
      data-native-chat-copy-image-src={copyableNativeChatImageSrc(displaySrc)}
      fallback={<ImageLabelChip label={label} />}
    />
  )
}

/** An attachment the gallery can show again later, read the same way its tile reads it. */
function galleryAttachment(
  block: ImageRef,
  runtimeContext: RuntimeFileOperationArgs | null | undefined,
  loadedRemoteUrls: ReadonlySet<string>
): NativeChatGalleryImage | null {
  const source = block.url?.trim() || block.path
  const label = nativeChatImageLabel(block)
  if (!source) {
    return null
  }
  const remote = classifyRemoteImageRefBlock(block)
  if (
    remote &&
    (remote.kind === 'http' ||
      (!loadedRemoteUrls.has(remote.url) && !isApprovedRemoteChatImageUrl(remote.url)))
  ) {
    return null
  }
  if (remote) {
    return { title: label, label, source: { kind: 'url', url: remote.url } }
  }
  if (renderableImageSource(source)) {
    return { title: label, label, source: { kind: 'url', url: source } }
  }
  const rawSrc = transcriptImageLocalRawSrc(block)
  return runtimeContext && rawSrc
    ? {
        title: label,
        label,
        source: {
          kind: 'local',
          rawSrc,
          filePath: block.path ?? source,
          connectionId: runtimeContext.connectionId,
          runtimeContext,
          access: TRANSCRIPT_IMAGE_ACCESS
        }
      }
    : null
}

export function NativeChatImageAttachments({
  blocks,
  runtimeContext,
  enablePreview: enablePreviewProp,
  className
}: {
  blocks: NativeChatBlock[]
  runtimeContext?: RuntimeFileOperationArgs | null
  /** Callers without an image owner get label-only chips. */
  enablePreview?: boolean
  className?: string
}): React.JSX.Element | null {
  const enablePreview = enablePreviewProp ?? runtimeContext !== undefined
  const t = useTranslate()
  const [viewing, setViewing] = useState<number | null>(null)
  const [loadedRemoteUrls, setLoadedRemoteUrls] = useState<ReadonlySet<string>>(() => new Set())
  const markRemoteLoaded = (url: string): void => {
    setLoadedRemoteUrls((current) => (current.has(url) ? current : new Set([...current, url])))
  }
  const images = blocks.filter((block) => block.type === 'image-ref')
  const isImageViewable = (block: ImageRef): boolean => {
    const remote = classifyRemoteImageRefBlock(block)
    return (
      !remote ||
      (remote.kind === 'https' &&
        (loadedRemoteUrls.has(remote.url) || isApprovedRemoteChatImageUrl(remote.url)))
    )
  }
  const viewableImages = images.filter(isImageViewable)
  const group = useRef<HTMLDivElement>(null)
  const galleryMessageId = useContext(NativeChatGalleryMessageContext)
  // Only images a tile can show join, so a label chip never becomes a step.
  const shown = enablePreview
    ? images.flatMap((block) => {
        const image = galleryAttachment(block, runtimeContext, loadedRemoteUrls)
        return image ? [{ block, image }] : []
      })
    : []
  const gallery = useNativeChatGalleryRecord(
    group,
    galleryMessageId && shown.length > 0
      ? {
          kind: 'group',
          messageId: galleryMessageId,
          blocks: shown.map(({ block }) => block),
          images: shown.map(({ image }) => image)
        }
      : null
  )
  if (images.length === 0) {
    return null
  }
  const imageKeyCounts = new Map<string, number>()
  if (!enablePreview) {
    return (
      <div className={cn('mb-2 flex flex-wrap gap-1.5', className)}>
        {images.map((image) => {
          const label =
            image.alt ??
            image.path ??
            image.url ??
            t('components.native-chat.transcript.imageFallback', 'Image')
          const imageKeyBase = `${label}-${image.url ?? ''}-${image.path ?? ''}`
          const occurrence = imageKeyCounts.get(imageKeyBase) ?? 0
          imageKeyCounts.set(imageKeyBase, occurrence + 1)
          const name =
            image.path && isNativeChatPastedImagePath(image.path)
              ? t('components.native-chat.composer.pastedImageLabel', 'Pasted image')
              : image.path
                ? basename(image.path)
                : label
          return <ImageLabelChip key={`${imageKeyBase}-${occurrence}`} label={name} title={label} />
        })}
      </div>
    )
  }
  return (
    <div
      ref={group}
      data-native-chat-gallery-item={gallery ? '' : undefined}
      className={cn('mb-2 flex flex-wrap gap-1.5', className)}
    >
      {images.map((image) => {
        const label =
          image.alt ??
          image.path ??
          image.url ??
          t('components.native-chat.transcript.imageFallback', 'Image')
        const imageKeyBase = `${label}-${image.url ?? ''}-${image.path ?? ''}`
        const occurrence = imageKeyCounts.get(imageKeyBase) ?? 0
        imageKeyCounts.set(imageKeyBase, occurrence + 1)
        const identity = transcriptImageIdentity(image, runtimeContext)
        const remote = classifyRemoteImageRefBlock(image)
        return (
          <NativeChatImageTile
            key={`${imageKeyBase}-${identity}-${occurrence}`}
            block={image}
            runtimeContext={runtimeContext}
            remoteLoaded={
              remote
                ? loadedRemoteUrls.has(remote.url) || isApprovedRemoteChatImageUrl(remote.url)
                : false
            }
            onRemoteImageLoaded={markRemoteLoaded}
            onOpen={() => {
              if (!(group.current && gallery?.tryOpen(group.current, image))) {
                const viewableIndex = viewableImages.indexOf(image)
                if (viewableIndex !== -1) {
                  setViewing(viewableIndex)
                }
              }
            }}
          />
        )
      })}
      <NativeChatImageViewer
        blocks={viewableImages}
        index={viewing}
        onIndexChange={setViewing}
        runtimeContext={runtimeContext}
      />
    </div>
  )
}
