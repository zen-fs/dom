// SPDX-License-Identifier: LGPL-3.0-or-later
import { WebStorageStore } from '@zenfs/dom/storage.js';
import assert from 'node:assert/strict';
import { suite, test } from 'node:test';
import { encodeUTF8 } from 'utilium';

/** Stores items as its own properties, like `Storage` */
function storage(): Storage & Record<string, string> {
	return Object.create({
		getItem(this: Record<string, string>, key: string): string | null {
			return Object.hasOwn(this, key) ? this[key] : null;
		},
		setItem(this: Record<string, string>, key: string, value: string): void {
			this[key] = value;
		},
		removeItem(this: Record<string, string>, key: string): void {
			delete this[key];
		},
	});
}

suite('WebStorage', () => {
	test('keys that are not IDs are skipped', () => {
		const backing = storage();
		backing.setItem('theme', 'dark');
		const store = new WebStorageStore(backing);

		store.set(5n, encodeUTF8('five'));
		assert.deepEqual(Array.from(store.keys()), [5n]);
		assert.deepEqual(store.get(5n), encodeUTF8('five'));
	});
});
