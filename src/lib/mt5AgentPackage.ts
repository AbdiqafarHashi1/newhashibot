// Ship only the canonical source and installation documents. Host configuration stays on the VPS.
export const agentFiles=import.meta.glob<string>([
 '/mt5-agent/*.py','/mt5-agent/*.ps1','/mt5-agent/README.md','/mt5-agent/requirements.txt',
 '/mt5-agent/gold_turbo/**/*.py','/mt5-agent/mql5/**/*.mq5',
],{query:'?raw',import:'default'});
