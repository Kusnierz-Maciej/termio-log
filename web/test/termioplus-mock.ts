// A real TERMIOPLUS's files (testdata/xml-termioplus-1301126) on the byte-level mock, live.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { XmlMockTransport } from '../src/hal/xml-mock-transport';

export const termioplusFile = (name: string) => readFileSync(resolve(process.cwd(), '../testdata/xml-termioplus-1301126', name), 'utf8');

export function termioplusMock(): XmlMockTransport {
  const mock = new XmlMockTransport();
  mock.live = true;
  mock.errorsText = termioplusFile('errors.xml');
  mock.files.set('c', termioplusFile('conf.xml'));
  mock.files.set('a', termioplusFile('tree.xml'));
  mock.files.set('f', termioplusFile('files.xml'));
  return mock;
}
