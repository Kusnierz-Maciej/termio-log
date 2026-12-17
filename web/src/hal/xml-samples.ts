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

/** The sample tree with a humidity sensor (sensor1: live values and alarm thresholds), as a TERMIOPLUS-E might have. */
export function withHumidity(tree: string): string {
  return tree
    .replace(
      '<node name="sensor0"><node name="value">',
      '<node name="sensor1"><node name="value"><var name="aktual" type="convertable">55500</var>' +
        '<var name="min" type="convertable">40000</var><var name="max" type="convertable">61200</var></node></node>' +
        '<node name="sensor0"><node name="value">',
    )
    .replace(
      '<node name="sensor0"><node name="alarm">',
      '<node name="sensor1"><node name="alarm"><var name="min" type="convertable"><prop name="min">0</prop><prop name="max">100000</prop>30000</var>' +
        '<var name="max" type="convertable"><prop name="min">0</prop><prop name="max">100000</prop>70000</var></node></node>' +
        '<node name="sensor0"><node name="alarm">',
    );
}
