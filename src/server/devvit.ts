/** The real Reddit and Redis wiring, used only inside Devvit. */
import {context, realtime, reddit, redis} from '@devvit/web/server'
import type {T1, T3} from '@devvit/web/shared'
import type {Ctx, RedditPort} from './game.ts'
import type {Store} from './store.ts'

export const devvitStore: Store = redis

export const devvitReddit: RedditPort = {
  async ensureWiki(subredditName, content) {
    let page
    try {
      page = await reddit.getWikiPage(subredditName, 'blobway')
    } catch {
      try {
        await reddit.createWikiPage({
          subredditName,
          page: 'blobway',
          content,
          reason: 'Create Blobway how-to page',
        })
      } catch (err) {
        console.warn(`wiki page setup failed for r/${subredditName}`, err)
      }
      return
    }
    try {
      await page.update(content, 'Refresh Blobway how-to page')
    } catch {
      console.warn(`wiki page update failed for r/${subredditName}`)
    }
  },
  async publishLive(channel, message) {
    await realtime.send(channel, message)
  },
  async snoovatarUrl(username) {
    return reddit.getSnoovatarUrl(username)
  },
  async submitDishPost({title, dish, fallback, byUser}) {
    const post = await reddit.submitCustomPost({
      title,
      entry: 'default',
      postData: dish,
      textFallback: {text: fallback},
      styles: {backgroundColor: '#F3E2B8FF', backgroundColorDark: '#2B2418FF'},
      ...(byUser
        ? {runAs: 'USER' as const, userGeneratedContent: {text: byUser.text}}
        : {}),
    })
    return {id: post.id, url: post.url}
  },
  async postScore(postId) {
    const post = await reddit.getPostById(postId as T3)
    return post.score
  },
  async stickyComment(postId, text) {
    const comment = await reddit.submitComment({
      id: postId as T3,
      text,
      runAs: 'APP',
    })
    await comment.distinguish(true)
    return comment.id
  },
  async replyAsUser(commentId, text) {
    await reddit.submitComment({id: commentId as T1, text, runAs: 'USER'})
  },
  async editComment(commentId, text) {
    const comment = await reddit.getCommentById(commentId as T1)
    await comment.edit({text})
  },
  async setUserFlair(subredditName, username, text) {
    await reddit.setUserFlair({
      subredditName,
      username,
      text,
      backgroundColor: '#F2C230',
      textColor: 'dark',
    })
  },
  async subscribeUser() {
    await reddit.subscribeToCurrentSubreddit()
  },
}

export function devvitCtx(): Ctx {
  return {
    userId: context.userId,
    username: context.username,
    postId: context.postId,
    subredditName: context.subredditName,
    postData: context.postData,
    now: Date.now(),
  }
}
