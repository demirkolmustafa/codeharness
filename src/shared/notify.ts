/** What the settings page is told about the Telegram connection. The bot token is never included. */
export interface NotifyStatus {
  connected: boolean;
  botName?: string;
  paired: boolean;
  pairingCode?: string;
  allowApprove: boolean;
  recent: { text: string; createdAt: string; state: 'sent' | 'waiting' | 'dropped'; error?: string }[];
}

