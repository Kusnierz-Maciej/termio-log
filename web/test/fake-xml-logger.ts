// The XML-like device-level fake (src/hal/fake-device.ts) set up as the XML demo was before it ran
// the real XML device (2026-12-17): two finished recordings, an alarm, the low-battery flag and the
// display's MIN / MAX. The page tests use it for the XML-only controls the XML device does not
// offer yet (Erase memory, alarm arrows) and for the shapes of every feature.
import { FakeLoggerDevice } from '../src/hal/fake-device';
import { naiveNow } from '../src/hal/time';

export function createFakeXmlLogger(humidity = false): FakeLoggerDevice {
  const fake = new FakeLoggerDevice('xmlLike', { hasHumidity: humidity });
  const now = naiveNow();
  const day = 86400_000;
  const fridgeTemp = (at: number) => Math.round((4.5 + 1.2 * Math.sin(at / 300) + 0.2 * Math.sin(at / 40)) * 100) / 100;
  const fridge = (t: Date): [number, number | null] => {
    const temp = fridgeTemp(t.getTime() / 1000);
    return [temp, humidity ? Math.round((55 + 4 * (temp - 4.5)) * 10) / 10 : null];
  };
  const start1 = new Date(Math.floor((now.getTime() - 2 * day) / 60_000) * 60_000);
  fake.addRecording(start1, 60, Array.from({ length: 1440 }, (_, i) => fridge(new Date(start1.getTime() + i * 60_000))), 'button', 'button');
  const start2 = new Date(start1.getTime() + day + 6 * 3600_000);
  fake.addRecording(start2, 300, Array.from({ length: 48 }, (_, i) => fridge(new Date(start2.getTime() + i * 300_000))), 'computer', 'computer');
  fake.measure = fridge;
  fake.alarms = { tempAboveMax: true, tempBelowMin: false, humAboveMax: false, humBelowMin: false };
  fake.batteryLow = true;
  fake.displayValues = { tempMin: 2.31, tempMax: 11.08, humMin: humidity ? 48.2 : null, humMax: humidity ? 71.5 : null };
  void fake.setName('DEMO XML');
  void fake.setClock(now);
  return fake;
}
