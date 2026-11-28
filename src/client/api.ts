/** Fetch wrappers for the game server. */
import {
  Endpoint,
  type ErrorRsp,
  type OkRsp,
  type ResultRsp,
  type SetReq,
  type StateRsp,
} from '../shared/api.ts'
import {apiSuffix} from './platform.ts'

type Out<T> = {ok: true; data: T} | {ok: false; error: ErrorRsp}

async function call<T>(
  endpoint: Endpoint,
  method: 'GET' | 'POST',
  body?: unknown,
): Promise<Out<T>> {
  let rsp: Response
  try {
    rsp = await fetch(`/${endpoint}${apiSuffix()}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : {'Content-Type': 'application/json'}),
      },
      ...(body === undefined ? {} : {body: JSON.stringify(body)}),
    })
  } catch (err) {
    return {
      ok: false,
      error: {
        error: `network error: ${err instanceof Error ? err.message : err}`,
        status: 0,
      },
    }
  }
  let json: unknown
  try {
    json = await rsp.json()
  } catch {
    json = undefined
  }
  if (!rsp.ok) {
    const e = (json as ErrorRsp | undefined) ?? {
      error: rsp.statusText,
      status: rsp.status,
    }
    return {ok: false, error: e}
  }
  return {ok: true, data: json as T}
}

export const api = {
  state: () => call<StateRsp>(Endpoint.State, 'GET'),
  start: () => call<OkRsp>(Endpoint.Start, 'POST', {}),
  set: (req: SetReq) => call<ResultRsp>(Endpoint.Set, 'POST', req),
  comment: () => call<OkRsp>(Endpoint.Comment, 'POST', {}),
  subscribe: () => call<OkRsp>(Endpoint.Subscribe, 'POST', {}),
}
