import net from 'node:net'

const blocked = new net.BlockList()
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(address, bits, 'ipv4')
// Only 2000::/3 is public on IPv6. The rest of this list sits inside it: tunnels that can hide a private IPv4 address, and documentation ranges.
for (const [address, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) blocked.addSubnet(address, bits, 'ipv6')
const publicV6 = new net.BlockList()
publicV6.addSubnet('2000::', 3, 'ipv6')

/** False for this computer, the home or office network, cloud metadata addresses and anything else that is not the open internet. */
export function isPublicAddress(ip: string) {
  if (net.isIPv4(ip)) return !blocked.check(ip, 'ipv4')
  return net.isIPv6(ip) && publicV6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6')
}
