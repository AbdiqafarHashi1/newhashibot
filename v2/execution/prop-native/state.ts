import {open, mkdir, readFile, rename, unlink} from 'node:fs/promises';
import {dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import type {Journal} from './reconciliation.js';

export class VenueJournal {
  constructor(private path: string, private binding?: string) {}

  async load(): Promise<Journal | null> {
    try {
      const value: Journal & {binding?:string} = JSON.parse(await readFile(this.path,'utf8'));
      if (value.binding !== this.binding) throw new Error('Venue journal belongs to a different account or environment');
      if (value.version !== 1 || !value.intent?.clientOrderId || !Array.isArray(value.alerts)) {
        throw new Error('Unsupported native execution journal');
      }
      return value;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async save(state: Journal) {
    const stage = this.path+'.'+randomUUID()+'.tmp';
    const file = await open(stage,'wx',0o600);
    try {
      try {
        await file.writeFile(JSON.stringify({...state,binding:this.binding})+'\n');
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(stage,this.path);
      const directory = await open(dirname(this.path),'r');
      try { await directory.sync(); } finally { await directory.close(); }
    } finally {
      await unlink(stage).catch(error => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      });
    }
  }

  async exclusive<T>(action: () => Promise<T>) {
    await mkdir(dirname(this.path),{recursive:true, mode:0o700});
    const lock = this.path+'.lock';
    const file = await open(lock,'wx',0o600);
    try {
      await file.writeFile(String(process.pid)+'\n');
      await file.sync();
      return await action();
    } finally {
      try { await file.close(); } finally { await unlink(lock); }
    }
  }
}
