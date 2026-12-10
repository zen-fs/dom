import { DOMParser } from '@xmldom/xmldom';
import { configureSingle } from '@zenfs/core';
import { copySync, data } from '@zenfs/devel/tests/setup';
import { XML } from '@zenfs/dom/xml';

const { documentElement } = new DOMParser().parseFromString('<fs></fs>', 'application/xml');

await configureSingle({ backend: XML, root: documentElement as unknown as Element });
copySync(data);
