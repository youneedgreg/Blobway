/**
 * Thin wrappers over @devvit/web/client. Outside Reddit (the local harness)
 * the Devvit calls are unavailable, so each wrapper falls back to something
 * sensible instead of throwing.
 */
import {
  context,
  navigateToPost,
  requestExpandedMode,
  showLoginPrompt,
  showShareSheet,
  showToast,
} from '@devvit/web/client'
import type {T3} from '@devvit/web/shared'

export const inReddit = Boolean(context)

export function postData(): unknown {
  return context?.postData
}

export function expand(ev: MouseEvent, entry: 'game' | 'maker' = 'game'): void {
  if (!inReddit) {
    location.href = `${entry}.html${location.search}`
    return
  }
  try {
    requestExpandedMode(ev, entry, {
      title: entry === 'maker' ? 'Make a dish' : 'Blobway',
    })
  } catch (err) {
    console.error('expand failed', err)
  }
}

export function toast(text: string): void {
  if (!inReddit) {
    console.log(`[toast] ${text}`)
    return
  }
  try {
    showToast(text)
  } catch {
    console.log(text)
  }
}

export function askLogin(): void {
  if (!inReddit) {
    alert(
      'Local harness: add ?user=yourname to the address to play as a signed-in user.',
    )
    return
  }
  try {
    showLoginPrompt()
  } catch (err) {
    console.error(err)
  }
}

export async function share(text: string): Promise<void> {
  if (!inReddit) {
    await navigator.clipboard?.writeText(text).catch(() => undefined)
    return
  }
  try {
    await showShareSheet({text, title: 'Blobway'})
  } catch (err) {
    console.error(err)
  }
}

export function openPost(postId: string): void {
  if (!inReddit) return
  try {
    navigateToPost(postId as T3)
  } catch (err) {
    console.error(err)
  }
}

/** Query string passed through to API calls (local harness: ?user=&post=). */
export function apiSuffix(): string {
  return inReddit ? '' : location.search
}
