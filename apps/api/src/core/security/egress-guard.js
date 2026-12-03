/**
 * EgressGuard (Node side) - SSRF protection for outbound requests made by the API itself
 * (source health checks). Mirrors the runtime's Python guard: every hop of a redirect
 * chain is resolved and refused if it points at a non-public address.
 */
import { lookup } from 'node:dns/promises';
import net from 'node:net';
import { env } from '../config/env.js';

const blocked = new net.BlockList();
for (const [range, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(range, prefix, 'ipv4');
for (const [range, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) {
  blocked.addSubnet(range, prefix, 'ipv6');
}

export class EgressBlockedError extends Error {}

export function isForbiddenAddress(address) {
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return blocked.check(mapped[1], 'ipv4');
  return blocked.check(address, net.isIPv6(address) ? 'ipv6' : 'ipv4');
}

export async function assertPublicUrl(url, { resolver = lookup, allowPrivate = env.EGRESS_ALLOW_PRIVATE } = {}) {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new EgressBlockedError(`scheme ${parsed.protocol} not allowed`);
  if (allowPrivate) return parsed;
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (/^localhost$|\.localhost$/i.test(host)) throw new EgressBlockedError(`${host} is a loopback name`);
  const addresses = net.isIP(host) ? [{ address: host }] : await resolver(host, { all: true });
  for (const { address } of addresses) {
    if (isForbiddenAddress(address)) throw new EgressBlockedError(`${host} resolves to non-public address ${address}`);
  }
  return parsed;
}

/** fetch() with manual, guarded redirects. */
export async function guardedFetch(url, { maxRedirects = 3, timeoutMs = 10_000, ...init } = {}) {
  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    await assertPublicUrl(current);
    const response = await fetch(current, { ...init, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      current = new URL(location, current).toString();
      continue;
    }
    return response;
  }
  throw new EgressBlockedError('too many redirects');
}
