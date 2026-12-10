// SPDX-License-Identifier: LGPL-3.0-or-later
import type { Backend, CreationOptions, InodeLike, StatsLike } from '@zenfs/core';
import { withErrno } from 'kerium';
import { _inode_fields, constants, FileSystem, Inode, Sync } from '@zenfs/core';
import { basename, dirname } from '@zenfs/core/path';
import { decodeASCII, encodeASCII } from 'utilium';
export interface XMLOptions {
	/**
	 * The root `fs` element
	 */
	root?: Element;
}

function get_stats(node: Element): Inode {
	const stats: Record<string, number | bigint> = {};
	for (const key of _inode_fields) {
		const value = node.getAttribute(key);
		if (value === null) continue;
		stats[key] = key == 'ino' || key == 'data' ? BigInt('0x' + value) : parseInt(value, 16);
	}
	const inode = new Inode(stats);
	inode.attributes.fromJSON(JSON.parse(node.getAttribute('attributes') ?? '{}') as Record<string, string>);
	return inode;
}

function set_stats(node: Element, stats: Readonly<Partial<InodeLike>>): void {
	for (const key of _inode_fields) {
		const value = stats[key];
		if (value !== undefined) node.setAttribute(key, value.toString(16));
	}
	if (stats.attributes) node.setAttribute('attributes', JSON.stringify(stats.attributes.toJSON()));
}

function get_paths(node: Element, contents: boolean = false): string[] {
	let paths: string[];
	try {
		const raw = contents ? node.textContent : node.getAttribute('paths');
		paths = JSON.parse(raw || '[]') as string[];
	} catch {
		paths = [];
	}
	return paths;
}

export class XMLFS extends Sync(FileSystem) {
	/** The inode number given to the next file or directory */
	protected nextIno = 1n;

	public constructor(
		/**
		 * @inheritDoc XMLOptions.root
		 */
		public readonly root: Element = new DOMParser().parseFromString('<fs></fs>', 'application/xml').documentElement
	) {
		super(0x20786d6c, 'xmltmpfs');

		for (const node of Array.from(this.root.children)) {
			const { ino } = get_stats(node);
			if (ino >= this.nextIno) this.nextIno = ino + 1n;
		}

		if (!this.existsSync('/')) this.create('mkdir', '/', { ino: 0n, mode: constants.S_IFDIR | 0o777, uid: 0, gid: 0 }).textContent = '[]';
	}

	public renameSync(oldPath: string, newPath: string): void {
		const node = this.get('rename', oldPath);
		if (this.existsSync(newPath)) {
			const target = this.get('rename', newPath);
			if (target === node) return;
			this.remove('rename', target, newPath);
		}
		this.add('rename', node, newPath);
		this.remove('rename', node, oldPath);

		if (!(get_stats(node).mode & constants.S_IFDIR)) return;

		for (const child of Array.from(this.root.children)) {
			const paths = get_paths(child).map(path => (path.startsWith(oldPath + '/') ? newPath + path.slice(oldPath.length) : path));
			child.setAttribute('paths', JSON.stringify(paths));
		}
	}

	public statSync(path: string): Inode {
		return get_stats(this.get('stat', path));
	}

	public createFileSync(path: string, options: CreationOptions): Inode {
		const parent = this.statSync(dirname(path));
		const inode = new Inode({
			ino: this.nextIno++,
			mode: options.mode | constants.S_IFREG,
			uid: parent.mode & constants.S_ISUID ? parent.uid : options.uid,
			gid: parent.mode & constants.S_ISGID ? parent.gid : options.gid,
		});
		this.create('createFile', path, inode);
		return inode;
	}

	public unlinkSync(path: string): void {
		const node = this.get('unlink', path);
		if (get_stats(node).mode & constants.S_IFDIR) throw withErrno('EISDIR');
		this.remove('unlink', node, path);
	}

	public rmdirSync(path: string): void {
		const node = this.get('rmdir', path);
		if (!(get_stats(node).mode & constants.S_IFDIR)) throw withErrno('ENOTDIR');
		if (this.readdirSync(path).length) throw withErrno('ENOTEMPTY');
		this.remove('rmdir', node, path);
	}

	public mkdirSync(path: string, options: CreationOptions): InodeLike {
		const parent = this.statSync(dirname(path));
		const inode = new Inode({
			ino: this.nextIno++,
			mode: options.mode | constants.S_IFDIR,
			uid: parent.mode & constants.S_ISUID ? parent.uid : options.uid,
			gid: parent.mode & constants.S_ISGID ? parent.gid : options.gid,
		});
		this.create('mkdir', path, inode).textContent = '[]';
		return inode;
	}

	public readdirSync(path: string): string[] {
		const node = this.get('readdir', path);
		if (!(get_stats(node).mode & constants.S_IFDIR)) throw withErrno('ENOTDIR');
		try {
			return JSON.parse(node.textContent);
		} catch (e) {
			throw withErrno('EIO', 'Invalid directory listing: ' + e);
		}
	}

	public linkSync(target: string, link: string): void {
		const node = this.get('link', target);
		this.add('link', node, link);
	}

	public touchSync(path: string, metadata: Partial<InodeLike>): void {
		const node = this.get('touch', path);
		set_stats(node, metadata);
		if (metadata.size === undefined || get_stats(node).mode & constants.S_IFDIR) return;
		const content = node.textContent ?? '';
		node.textContent = metadata.size < content.length ? content.slice(0, metadata.size) : content.padEnd(metadata.size, '\0');
	}

	public syncSync(): void {}

	public readSync(path: string, buffer: Uint8Array, offset: number, end: number): number {
		const node = this.get('read', path);
		const raw = encodeASCII(node.textContent.slice(offset, end));
		buffer.set(raw);
		return raw.byteLength;
	}

	public writeSync(path: string, buffer: Uint8Array, offset: number): number {
		const node = this.get('write', path);
		const data = decodeASCII(buffer);
		const after = node.textContent.slice(offset + data.length);
		node.textContent = node.textContent.slice(0, offset) + data + after;
		return buffer.byteLength;
	}

	public toString(): string {
		return new XMLSerializer().serializeToString(this.root);
	}

	protected get(syscall: string, path: string): Element {
		const nodes = this.root.children;
		if (!nodes) throw withErrno('EIO');
		for (let i = 0; i < nodes.length; i++) {
			if (get_paths(nodes[i]).includes(path)) return nodes[i];
		}
		throw withErrno('ENOENT');
	}

	protected create(syscall: string, path: string, stats: Partial<InodeLike> & Pick<StatsLike, 'mode'>): Element {
		if (this.existsSync(path)) throw withErrno('EEXIST');
		const node = this.root.ownerDocument.createElement('file');
		set_stats(node, stats);
		this.add(syscall, node, path);
		this.root.appendChild(node);
		return node;
	}

	protected add(syscall: string, node: Element, path: string, contents: boolean = false): void {
		const paths = get_paths(node, contents);
		paths.push(path);
		if (contents) {
			node.textContent = JSON.stringify(paths);
			return;
		}
		node.setAttribute('paths', JSON.stringify(paths));
		node.setAttribute('nlink', paths.length.toString(16));
		if (path != '/') {
			const parent = this.get(syscall, dirname(path));
			this.add(syscall, parent, basename(path), true);
		}
	}

	protected remove(syscall: string, node: Element, path: string, contents: boolean = false): void {
		const paths = get_paths(node, contents);

		const i = paths.indexOf(path);
		if (i == -1) return;
		paths.splice(i, 1);

		if (contents) {
			node.textContent = JSON.stringify(paths);
			return;
		}

		if (!paths.length) {
			node.parentNode?.removeChild(node);
		} else {
			node.setAttribute('paths', JSON.stringify(paths));
			node.setAttribute('nlink', paths.length.toString(16));
		}

		if (path != '/') {
			const parent = this.get(syscall, dirname(path));
			this.remove(syscall, parent, basename(path), true);
		}
	}
}

const _XML = {
	name: 'XML',
	options: {
		root: { type: 'object', required: false },
	},
	isAvailable(): boolean {
		return true;
	},
	create(options: XMLOptions) {
		return new XMLFS(options.root);
	},
} satisfies Backend<XMLFS, XMLOptions>;

type _XML = typeof _XML;
export interface XML extends _XML {}
/**
 * @experimental
 */
export const XML: XML = _XML;
