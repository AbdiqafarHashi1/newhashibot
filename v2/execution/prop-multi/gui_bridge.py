"""Local Windows GUI for side-by-side prop runners."""
from pathlib import Path
import subprocess
import sys

from runner_common import HERE, admin, read_config, read_state, save_atomic

SCRIPTS = {'mt5':'mt5_bridge_runner.py','bybit':'bybit_api_runner.py'}


def presets():
    manifest = read_state(HERE/'gui_bridge_presets.json')
    profiles = admin.load_profiles()
    result = {row['firm_profile']:row for row in manifest['presets']}
    if set(result)!=set(profiles):
        raise ValueError('GUI presets and planner registry disagree')
    for name, row in result.items():
        if set(row['stages'])!=set(profiles[name]['risk_per_trade']) or row['adapter']!=profiles[name]['adapter']:
            raise ValueError('GUI stage or transport differs from planner registry')
    return result


def choose(root,profile,stage,runner):
    entry = presets().get(profile)
    if not entry or stage not in entry['stages'] or entry['runner']!=runner:
        raise ValueError('Preset/stage does not belong to this execution lane')
    save_atomic(root/'selection.json',dict(firm_profile=profile,account_stage=stage))


def command(kind,config,root,submit):
    values = read_config(config)
    if values['environment']=='live':
        raise ValueError('GUI launches demo/testnet lanes. Live runner requires explicit CLI permission.')
    return [sys.executable,str(HERE/SCRIPTS[kind]),'--config',str(config),'--runtime-dir',str(root),
            '--submit' if submit else '--dry-run']


def main():
    import tkinter as tk
    from tkinter import filedialog, messagebox, ttk

    root = tk.Tk()
    root.title('HashiBridge · Crypto Prop')
    root.columnconfigure(0,weight=1)
    root.columnconfigure(1,weight=1)
    all_presets = presets()
    workers = {}

    class Lane:
        def __init__(self,kind,column):
            self.kind = kind
            self.frame = ttk.LabelFrame(root,text={'mt5':'MT5 Bridge','bybit':'Bybit API','manual':'Breakout · Manual'}[kind],
                                        padding=12)
            self.frame.grid(row=0 if kind!='manual' else 1,column=column,sticky='nsew',padx=8,pady=8)
            self.frame.columnconfigure(1,weight=1)
            self.config = tk.StringVar()
            self.output = tk.StringVar(value='Not started')
            self.submit = tk.BooleanVar(value=False)
            options = [name for name,row in all_presets.items() if row['runner']==kind]
            self.preset = tk.StringVar(value=options[0])
            self.stage = tk.StringVar(value='PHASE_1')
            self.path = tk.StringVar(value=str(Path.home()/'HashiBridge'/kind))
            ttk.Label(self.frame,text='Preset').grid(row=0,column=0,sticky='w')
            switch = ttk.Combobox(self.frame,textvariable=self.preset,values=options,state='readonly',width=24)
            switch.grid(row=0,column=1,sticky='ew')
            ttk.Label(self.frame,text='Stage').grid(row=1,column=0,sticky='w')
            self.stages = ttk.Combobox(self.frame,textvariable=self.stage,state='readonly',width=12)
            self.stages.grid(row=1,column=1,sticky='ew')
            switch.bind('<<ComboboxSelected>>',lambda _:self.update_stages())
            self.update_stages()
            ttk.Label(self.frame,text='State folder').grid(row=2,column=0,sticky='w')
            ttk.Entry(self.frame,textvariable=self.path,width=36).grid(row=2,column=1,sticky='ew')
            ttk.Button(self.frame,text='Save selection',command=self.save).grid(row=3,column=1,sticky='ew')
            if kind!='manual':
                ttk.Label(self.frame,text='Config JSON').grid(row=4,column=0,sticky='w')
                ttk.Entry(self.frame,textvariable=self.config).grid(row=4,column=1,sticky='ew')
                ttk.Button(self.frame,text='Browse…',command=self.browse).grid(row=4,column=2)
                ttk.Checkbutton(self.frame,text='Submit demo orders',variable=self.submit).grid(row=5,column=1,sticky='w')
                ttk.Button(self.frame,text='Start',command=self.start).grid(row=6,column=1,sticky='ew')
                ttk.Button(self.frame,text='Stop runner',command=self.stop).grid(row=6,column=2)
            ttk.Label(self.frame,textvariable=self.output,wraplength=320).grid(row=7,column=0,columnspan=3,sticky='w')
            self.directory = None
            self.poll()

        def update_stages(self):
            available = all_presets[self.preset.get()]['stages']
            self.stages.configure(values=available)
            if self.stage.get() not in available:
                self.stage.set(available[0])

        def browse(self):
            selected = filedialog.askopenfilename(filetypes=[('Config JSON','*.json')])
            if selected:
                self.config.set(selected)

        def save(self):
            try:
                directory = Path(self.path.get()).expanduser().resolve()
                if self.directory and self.directory!=directory:
                    raise ValueError('Stop this lane before changing its state folder')
                choose(directory,self.preset.get(),self.stage.get(),self.kind)
                self.output.set('Selection saved. Active worker changes preset after flat reconciliation.')
                return directory
            except (ValueError,OSError) as error:
                messagebox.showerror('Preset',str(error))
                return None

        def start(self):
            if self.kind in workers and workers[self.kind].poll() is None:
                return
            directory = self.save()
            if directory is None:
                return
            try:
                cmd = command(self.kind,Path(self.config.get()).resolve(),directory,self.submit.get())
                if self.submit.get() and not messagebox.askyesno('Confirm demo orders',
                    'Submit broker orders to the configured demo/testnet account?'):
                    return
                with (directory/'runner.log').open('a',encoding='utf-8') as log:
                    workers[self.kind] = subprocess.Popen(cmd,stdout=log,stderr=subprocess.STDOUT,
                        creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
                self.directory = directory
                self.output.set('Starting runner')
            except (ValueError,KeyError,OSError) as error:
                messagebox.showerror('Runner',str(error))

        def stop(self):
            worker = workers.get(self.kind)
            if worker and worker.poll() is None:
                worker.terminate()
                self.output.set('Stopping. Native protection remains at the venue.')
            self.directory = None

        def poll(self):
            worker = workers.get(self.kind)
            if worker and worker.poll() is None and self.directory:
                state = read_state(self.directory/'status.json')
                if state:
                    active = state.get('latest') or {}
                    self.output.set(f"{state['message']} · {active.get('firm_profile','Starting')}"
                                    f" / {active.get('account_stage','…')}")
            elif worker and self.directory:
                self.output.set('Runner stopped. Review runner.log.')
                self.directory = None
            self.frame.after(1400,self.poll)

    mt5 = Lane('mt5',0)
    bybit = Lane('bybit',1)
    Lane('manual',0)
    def close():
        for lane in (mt5,bybit):
            lane.stop()
        root.destroy()
    root.protocol('WM_DELETE_WINDOW',close)
    root.mainloop()


if __name__ == '__main__':
    main()
