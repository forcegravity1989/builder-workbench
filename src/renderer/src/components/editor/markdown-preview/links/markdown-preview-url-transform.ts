import { defaultUrlTransform } from 'react-markdown'
import { MARKDOWN_IMAGE_DATA_URL } from './markdown-image-data-url'
import { isWindowsAbsolutePathLike } from '../../../../../../shared/file-access/cross-platform-path'

export function markdownPreviewUrlTransform(value: string, key: string): string {
  if (
    (key === 'href' || key === 'src') &&
    (value.toLowerCase().startsWith('file:') || isWindowsAbsolutePathLike(value))
  ) {
    return value
  }
  if (
    key === 'src' &&
    (value.toLowerCase().startsWith('attachment:') || MARKDOWN_IMAGE_DATA_URL.test(value))
  ) {
    return value
  }

  return defaultUrlTransform(value)
}
