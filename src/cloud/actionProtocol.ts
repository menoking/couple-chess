import {
  ROOM_PROTOCOL_VERSION,
  type RoomAction,
  type RoomActionEnvelope,
  type Seat
} from '../rules/types';

export type EnvelopeRejectReason =
  | 'malformed'
  | 'protocol-mismatch'
  | 'duplicate-action'
  | 'unknown-device'
  | 'seat-mismatch'
  | 'untrusted-replace';

const isSeat = (value: unknown) => value === 0 || value === 1;
const isCount = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isCard = (value: unknown) => isRecord(value) && typeof value.task === 'string' && typeof value.themeName === 'string';
const isEntry = (value: unknown) => isRecord(value) && typeof value.key === 'string' && value.key.length > 0;
const isThemeIds = (value: unknown) => Array.isArray(value) && value.every(id => typeof id === 'string');

function hasActionFields(action: Record<string, unknown>): boolean {
  switch (action.type) {
    case 'patch': return isEntry(action);
    case 'patchBatch': return Array.isArray(action.entries) && action.entries.every(isEntry);
    case 'boardRoll': return isCount(action.runId) && isCount(action.expectedRoll);
    case 'gridDrawLine': return isCount(action.runId) && isCount(action.expectedLines) && isCount(action.index) && (action.kind === 'h' || action.kind === 'v');
    case 'jungleMove': return isCount(action.runId) && isCount(action.expectedMove) && isCount(action.from) && isCount(action.to);
    case 'goPlay': return isCount(action.runId) && isCount(action.expectedMove) &&
      (action.kind === 'pass' || action.kind === 'surrender' || (action.kind === 'place' && isCount(action.index)));
    case 'endTurn': case 'authorityEndTurn': case 'rouletteComplete': return isSeat(action.expectedTurn);
    case 'setTurn': return isSeat(action.turn);
    case 'mineReveal': case 'mineToggleFlag': return isSeat(action.expectedTurn) && isCount(action.index);
    case 'mineFinishEvent': return isCount(action.eventId);
    case 'enqueueCard': return isSeat(action.drawerSeat) && isSeat(action.executorSeat) &&
      typeof action.reason === 'string' && (action.card === undefined || isCard(action.card));
    case 'drawCard': case 'revealCard': case 'forceCloseCard': return isCount(action.cardId);
    case 'ackCard': return isCount(action.cardId) && (action.outcome === 'accept' || action.outcome === 'skip');
    case 'sealBid': return isCount(action.amount) && isCount(action.round);
    case 'sealSubmit': return typeof action.scope === 'string' && isCount(action.round) &&
      (action.value === null || typeof action.value === 'string' || Number.isFinite(action.value));
    case 'pickThemes': case 'lockLobby': case 'forceLobby': return Array.isArray(action.pool) &&
      action.pool.every(isCard) && (isThemeIds(action.themeIds) || (action.type === 'forceLobby' && action.themeIds === undefined));
    case 'bluffReady': return isCount(action.round) && Array.isArray(action.dice);
    case 'bluffChallenge': return isCount(action.round);
    case 'bluffNextRound': return isCount(action.round) && isSeat(action.nextStarter);
    case 'restart': case 'unlockLobby': return true;
    default: return false;
  }
}

export function validateActionEnvelope(
  value: unknown,
  deviceSeats: ReadonlyMap<string, Seat>,
  seenActionIds: ReadonlySet<string>
): { ok: true; envelope: RoomActionEnvelope } | { ok: false; reason: EnvelopeRejectReason } {
  if (!value || typeof value !== 'object') return { ok: false, reason: 'malformed' };
  const envelope = value as Partial<RoomActionEnvelope>;
  if (
    typeof envelope.protocolVersion !== 'number' ||
    typeof envelope.actionId !== 'string' || !envelope.actionId ||
    typeof envelope.deviceId !== 'string' || !envelope.deviceId ||
    (envelope.actorSeat !== 0 && envelope.actorSeat !== 1) ||
    !isCount(envelope.baseSeq) ||
    !envelope.action || typeof envelope.action !== 'object'
  ) return { ok: false, reason: 'malformed' };
  if (envelope.protocolVersion !== ROOM_PROTOCOL_VERSION) return { ok: false, reason: 'protocol-mismatch' };
  if (seenActionIds.has(envelope.actionId)) return { ok: false, reason: 'duplicate-action' };
  const mappedSeat = deviceSeats.get(envelope.deviceId);
  if (mappedSeat === undefined) return { ok: false, reason: 'unknown-device' };
  if (mappedSeat !== envelope.actorSeat) return { ok: false, reason: 'seat-mismatch' };
  if (envelope.action.type === 'replace') return { ok: false, reason: 'untrusted-replace' };
  if (!isRecord(envelope.action) || !hasActionFields(envelope.action)) return { ok: false, reason: 'malformed' };
  if (envelope.action.seat !== envelope.actorSeat) {
    return { ok: false, reason: 'seat-mismatch' };
  }
  return { ok: true, envelope: envelope as RoomActionEnvelope };
}

/** 身份与版本元数据是唯一信任源，业务 action 内的 baseSeq 由 envelope 覆盖。 */
export function normalizeEnvelopeAction(envelope: RoomActionEnvelope): RoomAction {
  const action: RoomAction = 'seat' in envelope.action
    ? { ...envelope.action, seat: envelope.actorSeat } as RoomAction
    : envelope.action;
  if (action.type === 'patch' || action.type === 'patchBatch') {
    return { ...action, baseSeq: envelope.baseSeq };
  }
  return action;
}

export function createActionEnvelope(
  action: RoomAction,
  deviceId: string,
  actorSeat: Seat,
  baseSeq: number,
  actionId = `${deviceId}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 9)}`,
  roomSessionId?: string
): RoomActionEnvelope {
  return {
    protocolVersion: ROOM_PROTOCOL_VERSION,
    actionId,
    deviceId,
    actorSeat,
    baseSeq,
    roomSessionId,
    action
  };
}
