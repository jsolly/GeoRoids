import type { WebSocket } from 'ws';
import type { GameEngine } from '../core/GameEngine';
import { GameStateBroadcaster } from '../services/GameStateBroadcaster';
import { MessageHandler } from './MessageHandler';

export class WebSocketCore {
  private gameEngine: GameEngine;
  private messageHandler: MessageHandler;
  private broadcaster: GameStateBroadcaster;

  /** `acknowledgementNow` replaces the broadcaster's realtime acknowledgement clock. */
  constructor(gameEngine: GameEngine, acknowledgementNow?: () => number) {
    this.gameEngine = gameEngine;
    this.broadcaster = new GameStateBroadcaster(gameEngine, acknowledgementNow);
    this.messageHandler = new MessageHandler(gameEngine, this.broadcaster);
    this.gameEngine.contactCombat.setSink((result) =>
      this.broadcaster.broadcastCombatResult(result)
    );
  }

  public startPeriodicGameStateBroadcast(): void {
    this.broadcaster.startPeriodicBroadcast();
  }

  public stopPeriodicGameStateBroadcast(): void {
    this.broadcaster.stopPeriodicBroadcast();
  }

  public handleClientMessage(message: unknown, ws: WebSocket): void {
    this.messageHandler.handleMessage(message, ws);
  }

  public sendError(ws: WebSocket, message: string): void {
    this.broadcaster.sendError(ws, message);
  }

  public removePlayer(id: string) {
    const removed = this.gameEngine.removePlayer(id);
    if (removed) {
      this.broadcaster.broadcastPlayerLeft(id);
    }
    return removed;
  }

  public getBroadcaster(): GameStateBroadcaster {
    return this.broadcaster;
  }

  public getMessageHandler(): MessageHandler {
    return this.messageHandler;
  }
}
