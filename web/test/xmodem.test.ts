// The XML line's command layer and XMODEM-CRC (docs/xml-protocol.md §§ 2–3) against the byte-level
// mock logger. Mirrors XmodemCommandClientTests.cs. Nothing here is from hardware: the vectors
// follow the protocol description.
import { describe, expect, it } from 'vitest';
import { dataFileXml } from '../src/hal/xml-files';
import { XmlMockTransport } from '../src/hal/xml-mock-transport';
import { Forbidden, XmlProtocolError, XmodemCommandClient, payloadText, xmodemBlock, xmodemCrc16 } from '../src/hal/xmodem';

/** Three blocks' worth, with the line breaks LogSoft drops. */
const tree =
  '<tploggerdata>\r\n' +
  Array.from({ length: 12 }, (_, i) => `  <var name="v${i + 1}" type="integer">${i + 1}</var>\r\n`).join('') +
  '</tploggerdata>';
const flat = (s: string) => s.replace(/[\r\n]/g, '');

function open() {
  const mock = new XmlMockTransport();
  mock.files.set('a', tree);
  mock.isOpen = true;
  return { mock, client: new XmodemCommandClient(mock) };
}

describe('XMODEM-CRC and the XML command layer', () => {
  it('the CRC is CRC-16/XMODEM', () => {
    expect(xmodemCrc16(new TextEncoder().encode('123456789'))).toBe(0x31c3);
    expect(xmodemCrc16([])).toBe(0);
  });

  it('a block is SOH, number, complement, padded data and the CRC high byte first', () => {
    const block = xmodemBlock(1, new TextEncoder().encode('Hi'));
    expect(block).toHaveLength(133);
    expect([...block.slice(0, 6)]).toEqual([0x01, 0x01, 0xfe, 0x48, 0x69, 0x00]);
    const crc = xmodemCrc16(block.slice(3, 131));
    expect([block[131], block[132]]).toEqual([crc >> 8, crc & 0xff]);
    expect(xmodemBlock(255, new Uint8Array())[2]).toBe(0);
  });

  it('a file comes in blocks and reads back without control bytes', async () => {
    const { mock, client } = open();
    const blocks: number[] = [];
    const data = await client.readFile('a', (n) => blocks.push(n));
    expect(data.length % 128).toBe(0);
    expect(payloadText(data)).toBe(flat(tree));
    expect(blocks.slice(0, 3)).toEqual([1, 2, 3]);
    expect(mock.commands).toEqual(['a']);
  });

  it('busy replies are waited out; a lost command is sent again', async () => {
    const { mock, client } = open();
    mock.busyReplies = 5;
    expect(payloadText(await client.readFile('a'))).toBe(flat(tree));
    mock.ignoreCommands = 2;
    expect(payloadText(await client.readFile('a'))).toBe(flat(tree));
    expect(mock.commands).toEqual(['a', 'a', 'a', 'a']);
  });

  it('no reply at all is an error after the retries', async () => {
    const { mock, client } = open();
    mock.ignoreCommands = 100;
    await expect(client.readFile('a')).rejects.toThrow(/No reply/);
    expect(mock.commands).toHaveLength(11);
  });

  it.each([
    [1, 0, 0],
    [2, 0, 0],
    [0, 2, 0],
    [0, 0, 1],
    [0, 0, 3],
  ])('a bad (%i), cut (%i) or repeated (%i) block is fixed and kept once', async (corrupt, cut, repeat) => {
    const { mock, client } = open();
    Object.assign(mock, { corruptBlock: corrupt, cutBlock: cut, repeatBlock: repeat });
    expect(payloadText(await client.readFile('a'))).toBe(flat(tree));
  });

  it('a refused command is an error', async () => {
    const { client } = open();
    await expect(client.readFile('f')).rejects.toThrow(XmlProtocolError);
  });

  it('a read refused for a moment is asked again', async () => {
    const { mock, client } = open();
    mock.refuseCommands = 2;
    expect(payloadText(await client.readFile('a'))).toBe(flat(tree));
    expect(mock.commands).toEqual(['a', 'a', 'a']);
  });

  it('a refused write, start or erase is not repeated', async () => {
    const { mock, client } = open();
    for (const act of [() => client.sendTreeChange('<a/>'), () => client.run('R'), () => client.runConfirmed('A'), () => client.erase(false)]) {
      mock.refuseCommands = 1;
      await expect(act()).rejects.toThrow(/refused/);
    }
    expect(mock.commands).toEqual(['s', 'R', 'A', 'e']);
  });

  // By the general commands; only erase() sends D / e.
  it.each([...Forbidden])('the forbidden command %s is never sent', async (c) => {
    const { mock, client } = open();
    await expect(client.readFile(c)).rejects.toThrow();
    await expect(client.run(c)).rejects.toThrow();
    await expect(client.runConfirmed(c)).rejects.toThrow();
    await expect(client.readText(c)).rejects.toThrow();
    expect(mock.commands).toEqual([]);
  });

  it('erase sends e with DELETE from firmware 1.42, and D confirmed with ACK before', async () => {
    const { mock, client } = open();
    mock.files.set('f', '<files><file/></files>');
    await client.erase(false);
    expect([mock.commands, mock.erased, mock.treeChanges]).toEqual([['e'], ['e'], []]); // DELETE is not a tree change
    await client.erase(true);
    expect([mock.commands, mock.erased]).toEqual([['e', 'D'], ['e', 'D']]);
    expect(mock.files.get('f')).toBe(dataFileXml([])); // no recordings left
  });

  it('a tree change goes out in blocks; a rejected one is an error', async () => {
    const { mock, client } = open();
    const change = `<tploggerdata><node name="config"><node name="device"><var name="name">${'x'.repeat(200)}</var></node></node></tploggerdata>`;
    mock.nakBlock = 2;
    await client.sendTreeChange(change);
    expect(mock.treeChanges).toEqual([change]);
    mock.rejectChange = true;
    await expect(client.sendTreeChange('<tploggerdata/>')).rejects.toThrow(/rejected/);
  });

  it('start, stop and the confirmed commands; text replies', async () => {
    const { mock, client } = open();
    await client.run('R');
    expect(mock.recording).toBe(true);
    await client.run('S');
    expect(mock.recording).toBe(false);
    await client.runConfirmed('A');
    await client.runConfirmed('B');
    expect(mock.confirmed).toEqual(['A', 'B']);
    mock.errorsText = '<errors><module name="rtc" type="flags">1</module></errors>';
    expect(await client.readText('X')).toBe(mock.errorsText);
    await expect(client.run('A')).rejects.toThrow(RangeError);
    await expect(client.readFile('s')).rejects.toThrow(RangeError);
  });
});
