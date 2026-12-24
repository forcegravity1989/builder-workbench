// Keep embedded images in the browser's image context, never in navigable links.
export const MARKDOWN_IMAGE_DATA_URL =
  /^data:image\/(?:svg\+xml|png|jpeg|gif|webp|avif);base64,[a-z0-9+/]+={0,2}$/i
