import 'fake-indexeddb/auto';

import { configureSingle } from '@zenfs/core';
import { copyAsync, data } from '@zenfs/devel/tests/setup';
import { after } from 'node:test';
import { IndexedDB } from '@zenfs/dom/IndexedDB';

await configureSingle({ backend: IndexedDB, storeName: 'test' });
await copyAsync(data);

after(() => {
	indexedDB.deleteDatabase('test');
});
