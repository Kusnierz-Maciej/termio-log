// The synthetic XML-line files (repo testdata/xml-synthetic/, not from a logger), served by the
// byte-level mock: the offline dump on the Service page and tests. Mirrors
// XmlMockTransport.WithSamples in C#. A module of its own, so only the pages that use it carry the
// files.

import changes from '../../../testdata/xml-synthetic/changes.xml?raw';
import conf from '../../../testdata/xml-synthetic/conf.xml?raw';
import errors from '../../../testdata/xml-synthetic/errors.xml?raw';
import files from '../../../testdata/xml-synthetic/files.xml?raw';
import tree from '../../../testdata/xml-synthetic/tree.xml?raw';
import { XmlMockTransport } from './xml-mock-transport';

/** live: the mock's tree follows changes and commands (XmlMockTransport.live), for device tests and the demo. */
export function xmlSampleMock(live = false): XmlMockTransport {
  const mock = new XmlMockTransport();
  mock.live = live;
  mock.files.set('c', conf);
  mock.files.set('a', tree);
  mock.files.set('d', changes);
  mock.files.set('f', files);
  mock.errorsText = errors;
  return mock;
}
