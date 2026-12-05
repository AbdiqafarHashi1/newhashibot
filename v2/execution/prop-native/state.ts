import {open, mkdir, readFile, rename, unlink} from 'node:fs/promises';
import {dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import type {Journal} from './reconciliation.js';

export class DurableJson<T extends object> {
  constructor(private path: string, private validate: (value: T) => void) {}

  async load(): Promise<T | null> {
    try {
      const value = JSON.parse(await readFile(this.path,'utf8')) as T;
      this.validate(value);
      return value;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async save(state: T) {
    const stage = this.path+'.'+randomUUID()+'.tmp';
    const file = await open(stage,'wx',0o600);
    try {
      try {
        await file.writeFile(JSON.stringify(state)+'\n');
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
    // Holding a pipe open keeps the kernel's lock alive. Process death closes the
    // pipe, so a VPS restart does not require removing an on-disk lock file.
    const helper=spawn('flock',['-n','-E','75',this.path+'.lock','sh','-c','printf READY; cat >/dev/null'],
      {stdio:['pipe','pipe','ignore']});
    helper.stdin.on('error',()=>{});
    const stopped=new Promise<void>(resolve=>helper.once('close',()=>resolve()));
    try {
      await new Promise<void>((resolve,reject)=>{
        helper.stdout.once('data',()=>resolve());
        helper.once('error',reject);
        helper.once('close',code=>reject(new Error(code===75?'Prop state is busy':'Cannot obtain prop state lock')));
      });
      return await action();
    } finally {
      helper.stdin.end();
      await stopped;
    }
  }
}

export class VenueJournal {
  private file: DurableJson<Journal & {binding?:string}>;
  constructor(path:string,private binding?:string) {
    this.file=new DurableJson(path,value=>{
      if (value.binding!==binding) throw new Error('Venue journal belongs to a different account or environment');
      if (value.version!==1 || !value.intent?.clientOrderId || !Array.isArray(value.alerts)) {
        throw new Error('Unsupported native execution journal');
      }
    });
  }
  load() {return this.file.load();}
  save(state:Journal) {return this.file.save({...state,binding:this.binding});}
  exclusive<T>(action:()=>Promise<T>) {return this.file.exclusive(action);}
}
