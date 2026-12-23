import { request as httpsRequest } from 'node:https'
import { request as httpRequest, type IncomingMessage } from 'node:http'
import { isIP } from 'node:net'
import { pipeline } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import { unbracketHost } from './proxy-security'

/** An upstream failure whose message is safe, and useful, to show to the user. */
export class UpstreamError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message)
    this.name = 'UpstreamError'
  }
}

export interface PinnedResponse {
  status: number
  /** Size of the decompressed response. */
  bytes: number
  json: unknown
}

export interface PinnedRequestOptions {
  headers: Record<string, string>
  body: string
  /** Deadline for the whole exchange in ms, not an idle timeout. */
  timeout: number
  /** Cap on the decompressed response, in bytes. */
  maxResponseSize: number
}

const DECODERS = {
  gzip: createGunzip,
  deflate: createInflate,
  br: createBrotliDecompress
} as const

/**
 * POSTs to an already-resolved IP address, which prevents DNS rebinding: the
 * address that passed the check is the one connected to. The original hostname
 * still goes in the Host header and TLS SNI, so certificates validate.
 * Redirects are refused, and every way the upstream can stall or break off
 * ends in a rejection before the deadline.
 */
export async function pinnedRequest(
  url: URL,
  resolvedIP: string,
  options: PinnedRequestOptions
): Promise<PinnedResponse> {
  const isHttps = url.protocol === 'https:'
  const hostname = unbracketHost(url.hostname)
  const signal = AbortSignal.timeout(options.timeout)

  try {
    const res = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = (isHttps ? httpsRequest : httpRequest)(
        {
          hostname: resolvedIP,
          port: Number(url.port) || (isHttps ? 443 : 80),
          path: url.pathname + url.search,
          method: 'POST',
          headers: {
            ...options.headers,
            Host: url.host,
            'Content-Length': Buffer.byteLength(options.body).toString()
          },
          signal,
          // SNI must be a name, never an IP literal (RFC 6066)
          ...(isHttps && !isIP(hostname) ? { servername: hostname } : {})
        },
        resolve
      )
      req.on('error', reject)
      req.end(options.body)
    })

    const status = res.statusCode ?? 0
    if (status >= 300 && status < 400) {
      res.destroy()
      throw new UpstreamError(
        502,
        'The endpoint redirects, and the proxy does not follow redirects. Use its final URL.'
      )
    }

    const createDecoder = DECODERS[res.headers['content-encoding'] as keyof typeof DECODERS]
    // pipeline() carries an error or early close on the socket into the decoder
    const stream = createDecoder ? pipeline(res, createDecoder(), () => {}) : res

    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      size += chunk.length
      if (size > options.maxResponseSize) {
        res.destroy()
        throw new UpstreamError(413, 'The response is too large for the proxy. Ask for fewer records or fields.')
      }
      chunks.push(chunk)
    }
    signal.throwIfAborted()

    try {
      // GraphQL servers often send errors with a 4xx/5xx status; pass their JSON through
      return { status, bytes: size, json: JSON.parse(Buffer.concat(chunks).toString('utf-8')) }
    } catch {
      throw new UpstreamError(status >= 400 ? status : 502, `The endpoint answered HTTP ${status} without JSON.`)
    }
  } catch (error) {
    if (signal.aborted) throw new UpstreamError(504, 'The endpoint took too long to respond.')
    throw error
  }
}
