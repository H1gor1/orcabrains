import WebSocket from 'ws'
import {
  inspectorEventSchema,
  inspectorReplySchema,
  type InspectorEvent,
  type InspectorRequest
} from './node-inspector-protocol'

type Reply = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timeout: NodeJS.Timeout
}

export class NodeInspectorConnection {
  private readonly socket: WebSocket
  private readonly replies = new Map<number, Reply>()
  private nextId = 0

  constructor(
    url: string,
    onOpen: () => void,
    onEvent: (event: InspectorEvent) => void,
    onClose: (error?: Error) => void
  ) {
    this.socket = new WebSocket(url, { handshakeTimeout: 5000, maxPayload: 8 * 1024 * 1024 })
    this.socket.once('open', onOpen)
    this.socket.once('error', onClose)
    this.socket.once('close', () => {
      for (const reply of this.replies.values()) {
        clearTimeout(reply.timeout)
        reply.reject(new Error('Node inspector disconnected.'))
      }
      this.replies.clear()
      onClose()
    })
    this.socket.on('message', (data) => {
      let message: unknown
      try {
        message = JSON.parse(data.toString())
      } catch {
        onClose(new Error('Node inspector sent an invalid message.'))
        return
      }
      const event = inspectorEventSchema.safeParse(message)
      if (event.success) {
        onEvent(event.data)
        return
      }
      const response = inspectorReplySchema.safeParse(message)
      if (!response.success) {
        return
      }
      const { id, error, result } = response.data
      const reply = this.replies.get(id)
      if (!reply) {
        return
      }
      this.replies.delete(id)
      clearTimeout(reply.timeout)
      if (error) {
        reply.reject(new Error(error.message))
      } else {
        reply.resolve(result)
      }
    })
  }

  request(request: InspectorRequest): Promise<unknown> {
    if (this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Node inspector is unavailable.'))
    }
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.replies.delete(id)
        reject(new Error(`Node inspector timed out during ${request.method}.`))
      }, 5000)
      this.replies.set(id, { resolve, reject, timeout })
      this.socket.send(JSON.stringify({ id, ...request }), (error) => {
        if (error) {
          clearTimeout(timeout)
          this.replies.delete(id)
          reject(error)
        }
      })
    })
  }

  close(): void {
    this.socket.terminate()
  }
}
