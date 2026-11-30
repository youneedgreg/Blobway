/**
 * Devvit Journeys events. Reddit only records them once the app is
 * allowlisted; until then each call returns a "not allowlisted" receipt,
 * which is logged so you can see it during playtest. Never blocks the game.
 */
import {telemetry} from '@devvit/analytics/client/reddit'
import {inReddit} from './platform.ts'

function log(what: string, p: Promise<{receipt?: {status: string}}>): void {
  p.then(r =>
    console.log(`[journey] ${what}: ${r.receipt?.status ?? 'no receipt'}`),
  ).catch(err => console.warn(`[journey] ${what} failed`, err))
}

export const journey = {
  ready(): void {
    if (inReddit) log('App.Ready', telemetry.appReady())
  },
  start(): void {
    if (inReddit) log('Journey.Start', telemetry.startJourney())
  },
  progress(fed: number, total: number): void {
    if (inReddit)
      log(
        'Journey.Progress',
        telemetry.progress({
          progress: Math.min(1, fed / total),
          action: 'oat_fed',
        }),
      )
  },
  interaction(
    action:
      | 'cut'
      | 'undo'
      | 'reset'
      | 'share'
      | 'comment'
      | 'subscribe'
      | 'help'
      | 'first_tendril',
    actionDetails?: string,
  ): void {
    if (inReddit)
      log('Journey.Interaction', telemetry.interaction({action, actionDetails}))
  },
  end(perfect: boolean, lengthMm: number): void {
    if (inReddit) {
      log(
        'Journey.End',
        telemetry.endJourney({
          complete: true,
          game: {win: perfect, score: Math.round(lengthMm * 10)},
        }),
      )
    }
  },
}
