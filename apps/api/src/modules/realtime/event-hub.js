/**
 * EventHub - Server-Sent Events fan-out (alerts, run progress, presence).
 * PresenceRegistry - who is online and which page each browser tab shows.
 *
 * Both live in process memory, which is correct for a single API instance; ADR-0005
 * describes moving them to a shared broker (e.g. Redis pub/sub) to scale out.
 */
import { randomUUID } from 'node:crypto';

const HEARTBEAT_MS = 25_000;
const PRESENCE_TTL_MS = 60_000;

class EventHub {
  constructor() {
    this.clients = new Map(); // connectionId -> { res, user }
    this.timer = null;
  }

  connect(req, res) {
    const id = randomUUID();
    res.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    res.write(`retry: 5000\nevent: hello\ndata: ${JSON.stringify({ connectionId: id })}\n\n`);
    this.clients.set(id, { res, user: req.user });
    this.ensureHeartbeat();
    req.on('close', () => {
      this.clients.delete(id);
      presence.dropConnection(id);
    });
    return id;
  }

  ensureHeartbeat() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      for (const { res } of this.clients.values()) res.write(': keep-alive\n\n');
      presence.expire();
    }, HEARTBEAT_MS);
    this.timer.unref?.();
  }

  #send(res, event, data) {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  toUser(userId, event, data) {
    for (const client of this.clients.values()) if (client.user.id === userId) this.#send(client.res, event, data);
  }

  toRoles(roles, event, data) {
    const set = new Set(roles);
    for (const client of this.clients.values()) if (set.has(client.user.role)) this.#send(client.res, event, data);
  }

  broadcast(event, data) {
    for (const client of this.clients.values()) this.#send(client.res, event, data);
  }

  get connectionCount() {
    return this.clients.size;
  }

  closeAll() {
    for (const { res } of this.clients.values()) res.end();
    this.clients.clear();
    clearInterval(this.timer);
    this.timer = null;
  }
}

class PresenceRegistry {
  constructor() {
    this.entries = new Map(); // `${userId}:${tabId}` -> entry
  }

  update(user, { tabId, connectionId, path, title, entityType, entityId, editing }) {
    const key = `${user.id}:${tabId}`;
    const previous = this.entries.get(key);
    const entry = {
      key, tabId, connectionId: connectionId ?? previous?.connectionId ?? null,
      userId: user.id, name: user.fullName, role: user.role,
      path, title, entityType: entityType ?? null, entityId: entityId ?? null, editing: Boolean(editing),
      since: previous?.path === path ? previous.since : new Date().toISOString(),
      seenAt: Date.now(),
    };
    this.entries.set(key, entry);
    this.publish();
    return entry;
  }

  remove(user, tabId) {
    if (this.entries.delete(`${user.id}:${tabId}`)) this.publish();
  }

  dropConnection(connectionId) {
    let changed = false;
    for (const [key, entry] of this.entries) {
      if (entry.connectionId === connectionId) {
        this.entries.delete(key);
        changed = true;
      }
    }
    if (changed) this.publish();
  }

  expire() {
    const cutoff = Date.now() - PRESENCE_TTL_MS;
    let changed = false;
    for (const [key, entry] of this.entries) {
      if (entry.seenAt < cutoff) {
        this.entries.delete(key);
        changed = true;
      }
    }
    if (changed) this.publish();
  }

  list() {
    return [...this.entries.values()]
      .map(({ seenAt, connectionId, ...rest }) => rest)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  viewersOf(entityType, entityId) {
    return this.list().filter((e) => e.entityType === entityType && String(e.entityId) === String(entityId));
  }

  publish() {
    hub.broadcast('presence', { entries: this.list() });
  }
}

export const hub = new EventHub();
export const presence = new PresenceRegistry();
