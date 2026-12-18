// @vitest-environment happy-dom
// The line by USB ID in the web app: the picker offers both lines and takes an FT260's UART
// interface; the session builds the XML device on an FT260 and keeps the Modbus tools (link test,
// diagnostics) away from it. Against a fake FT260 in front of the XML mock; not run on hardware.
import { afterEach, describe, expect, it } from 'vitest';
import { Session } from '../src/app/session';
import { WebFt260Transport } from '../src/hal/ft260';
import { LoggerFilters, isAnyLogger, knownLoggers, loggerLine, requestLogger } from '../src/hal/webhid-transport';
import { xmlSampleMock } from '../src/hal/xml-samples';
import { FakeFt260 } from './fake-ft260';

const modbusReader = { vendorId: 0x7878, productId: 0x7000, collections: [] } as unknown as HIDDevice;
const ft260I2c = { vendorId: 0x0403, productId: 0x6030, collections: [{ outputReports: [] }] } as unknown as HIDDevice;

function xmlLogger() {
  const mock = xmlSampleMock(true);
  return { mock, hid: new FakeFt260(mock) as unknown as HIDDevice };
}

describe('line by USB ID', () => {
  afterEach(() => {
    delete (navigator as { hid?: unknown }).hid;
  });

  it('tells the line by the USB ID and takes only the UART interface of an FT260', async () => {
    const { hid } = xmlLogger();
    expect(loggerLine(modbusReader)).toBe('modbus');
    expect(loggerLine(hid)).toBe('xml');
    expect(isAnyLogger(ft260I2c)).toBe(false);

    let filters: HIDDeviceFilter[] = [];
    Object.defineProperty(navigator, 'hid', {
      configurable: true,
      value: {
        requestDevice: async (o: { filters: HIDDeviceFilter[] }) => ((filters = o.filters), [ft260I2c, hid]),
        getDevices: async () => [ft260I2c, hid, modbusReader],
      },
    });
    expect(await requestLogger()).toBe(hid);
    expect(filters).toEqual(LoggerFilters);
    expect(await knownLoggers()).toEqual([hid, modbusReader]);
  });

  it('an FT260 gets the XML device, read through the bridge', async () => {
    const { mock, hid } = xmlLogger();
    const session = new Session();
    await session.useDevice(hid);
    expect(session.line).toBe('xml');
    expect(session.profile?.line).toBe('xml');
    expect(session.info?.name).toBe('Fridge 2');
    expect(session.features?.triggers).toBe(true);
    expect((await session.readLive()).temperature).toBe(4.375);
    expect(mock.commands).toEqual(['c', 'a', 'd']);
  });

  it('the Modbus tools are refused on an XML logger, before anything is sent', async () => {
    const { mock, hid } = xmlLogger();
    const session = new Session();
    await session.useDevice(hid);
    mock.commands.length = 0;
    await expect(session.runLinkTest(1)).rejects.toThrow(/logger with USB port/);
    await expect(session.runRaw(async () => 0, hid)).rejects.toThrow(/logger with USB port/);
    expect(mock.commands).toEqual([]);

    // An XML op gets the bridge (the dump), and the session reconnects after it.
    const bridge = await session.runRaw(async (t) => t instanceof WebFt260Transport, undefined, 'xml');
    expect(bridge).toBe(true);
    await expect(session.runRaw(async () => 0, modbusReader, 'xml')).rejects.toThrow(/not a logger with USB port/);
    expect((await session.readLive()).temperature).toBe(4.375);
  });
});
