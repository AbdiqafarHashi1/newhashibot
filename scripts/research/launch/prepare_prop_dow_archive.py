"""Reorder unique whole days, keeping every original US30 quote and its intraday order."""
from datetime import datetime
from hashlib import file_digest
from itertools import groupby
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import shutil
import sys
from zipfile import ZipFile

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'execution-frontier'))
from acquire import acquire, out


def run():
    archive=out/'US30-2026-10.zip'
    with TemporaryDirectory() as directory:
        work=Path(directory)
        days={}
        with ZipFile(archive) as src:
            members=src.namelist()
            if len(members)!=1:
                raise ValueError('Expected exactly one vendor CSV')
            with src.open(members[0]) as rows:
                header=next(rows)
                for stamp,block in groupby(rows,key=lambda row:row.split(b',',3)[2][1:11].decode('ascii')):
                    if stamp in days or not stamp.startswith('2026-10-'):
                        raise ValueError(f'Duplicate or out-of-scope day: {stamp}')
                    datetime.fromisoformat(stamp)
                    path=work/f'{stamp}.csv'
                    with path.open('wb') as dest:
                        for row in block:
                            dest.write(row)
                    with path.open('rb') as f:
                        days[stamp]=file_digest(f,'sha256').hexdigest()
        ordinal=list(days)
        if ordinal==sorted(days):
            raise ValueError('Expected vendor day-block inversion')
        normalized=work/'ordered.zip'
        with ZipFile(normalized,'w') as z,z.open('ordered.csv','w',force_zip64=True) as sink:
            sink.write(header)
            for day in sorted(days):
                with (work/f'{day}.csv').open('rb') as block:
                    shutil.copyfileobj(block,sink)
        manifest=acquire(('US30','2026-10'),ordered_input=normalized)
        manifest['normalization']={
            'method':'Sort unique date blocks. Original row bytes and per-day order retained.',
            'originalOrder':ordinal,'dateBlockSha256':days,
        }
        (out/'US30-1m-2026-10.manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')


if __name__=='__main__':
    run()
