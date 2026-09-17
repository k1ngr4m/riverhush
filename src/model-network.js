import { BlockList, isIP } from 'node:net';

const privateNetworks = new BlockList();
for (const [ip, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) privateNetworks.addSubnet(ip, prefix);
const publicV6 = new BlockList(); publicV6.addSubnet('2000::', 3, 'ipv6');
for (const [ip, prefix] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]]) privateNetworks.addSubnet(ip, prefix, 'ipv6');
export const publicAddress = address => isIP(address) === 4 ? !privateNetworks.check(address) : isIP(address) === 6 && publicV6.check(address, 'ipv6') && !privateNetworks.check(address, 'ipv6');

const lanNetworks = new BlockList();
for (const [ip, prefix] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16]]) lanNetworks.addSubnet(ip, prefix);
export const lanAddress = address => isIP(address) === 4 && lanNetworks.check(address);
