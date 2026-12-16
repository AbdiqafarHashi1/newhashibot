"""Monotonic command polling; only proven idle, successful empty polls back off."""


class CommandPollCadence:
    def __init__(self, active_interval, idle_max_interval):
        self.active_interval = active_interval
        self.idle_max_interval = idle_max_interval
        self.reset()

    def reset(self):
        self.last_poll = None
        self.interval = self.active_interval

    def due(self, now, verified_idle):
        if not verified_idle:
            self.interval = self.active_interval
        return self.last_poll is None or now - self.last_poll >= self.interval

    def completed(self, now, processed, verified_idle):
        # Anchor to request start: a slow poll must not add another active
        # interval after it returns before an urgent command can be claimed.
        self.last_poll = now
        # False is the runtime failure sentinel, not a successful zero count.
        if verified_idle and type(processed) is int and processed == 0:
            self.interval = min(self.idle_max_interval, self.interval * 2)
        else:
            self.interval = self.active_interval
