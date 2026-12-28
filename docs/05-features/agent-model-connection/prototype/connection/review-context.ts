import { createContext, useContext, type Dispatch, type SetStateAction } from 'react'
import type { Draft, Saved } from './review-fixtures'

type ReviewState = {
  saved: Record<string, Saved>
  drafts: Record<string, Draft>
  setSaved: Dispatch<SetStateAction<Record<string, Saved>>>
  setDrafts: Dispatch<SetStateAction<Record<string, Draft>>>
  openCodeFormat: 'v1' | 'v2'
  failWrites: boolean
}

export const ReviewContext = createContext<ReviewState | null>(null)

export function useReview() {
  const review = useContext(ReviewContext)
  if (!review) {
    throw new Error('Model connection review panel requires the review host.')
  }
  return review
}
