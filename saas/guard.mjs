// Loaded before anything else in each company's server process.
// It limits where that process may connect. In shared hosting, a webhook or
// gateway address typed by one company must never reach the hosting network:
// another company's process, the control database or the cloud metadata service.
// The check runs on the address actually being connected to, after the name
// lookup, so a public name that points at a private address is refused too.
import net from "node:net";
import dns from "node:dns";

const blocked = new net.BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
])
  blocked.addSubnet(address, prefix, "ipv4");

/** True for any address that is not an ordinary public internet address. */
export function privateAddress(ip) {
  if (net.isIPv4(ip)) return blocked.check(ip, "ipv4");
  if (!net.isIPv6(ip)) return true;
  // new URL() writes every IPv6 form the same way, including ::ffff:127.0.0.1
  const text = new URL("http://[" + ip.split("%")[0] + "]/").hostname.slice(1, -1);
  // Only 2000::/3 is public. That leaves out loopback, link-local, private,
  // multicast and the forms that carry an IPv4 address inside (::ffff:, 64:ff9b::).
  const first = parseInt(text.split(":")[0] || "0", 16);
  if (first < 0x2000 || first > 0x3fff) return true;
  // 6to4 and Teredo also carry an IPv4 address, and 2001:db8:: is documentation.
  return /^(2002:|2001:0?:|2001::|2001:db8:)/.test(text);
}

/** Names and addresses the operator allows, such as the database. "host:port, host:port" */
export const allowList = (text = "") =>
  new Set(
    text
      .split(",")
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean),
  );

const refusal = (where) =>
  Object.assign(Error("Connection to a private address refused: " + where), {
    code: "EBOXYEGRESS",
  });

export function installGuard(allow, socketFolder = "") {
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    // Node passes either (options), (port, host), (path) or one prepared array.
    const list = Array.isArray(args[0]) ? args[0] : args;
    const options =
      typeof list[0] === "object" && list[0]
        ? list[0]
        : typeof list[0] === "string" && !/^\d+$/.test(list[0])
          ? { path: list[0] }
          : { port: list[0], host: typeof list[1] === "string" ? list[1] : undefined };
    const done = list.findLast((x) => typeof x === "function");
    const go = (o) => connect.call(this, o, ...(done ? [done] : []));
    const stop = (where) => {
      process.nextTick(() => this.destroy(refusal(where)));
      return this;
    };
    if (options.path)
      return socketFolder && String(options.path).startsWith(socketFolder)
        ? go(options)
        : stop("local socket");
    const host = String(options.host || "localhost").toLowerCase(),
      where = host + ":" + Number(options.port);
    if (allow.has(where)) return go(options);
    if (net.isIP(host)) return privateAddress(host) ? stop(where) : go(options);
    const lookup = options.lookup || dns.lookup;
    return go({
      ...options,
      lookup: (name, o, reply) =>
        lookup(name, o, (error, address, family) => {
          if (error) return reply(error);
          const found = Array.isArray(address) ? address.map((x) => x.address) : [address];
          if (!found.length || found.some(privateAddress)) return reply(refusal(where));
          reply(null, address, family);
        }),
    });
  };
}

if (process.env.BOXY_TENANT)
  installGuard(
    allowList(process.env.BOXY_EGRESS_ALLOW),
    process.env.CLOUD_SQL_INSTANCE
      ? "/cloudsql/" + process.env.CLOUD_SQL_INSTANCE + "/"
      : "",
  );
