export interface IncomingMessage {
  messageId: string
  groupId: string
  sender?: string
  text: string
  timestamp: number
}
