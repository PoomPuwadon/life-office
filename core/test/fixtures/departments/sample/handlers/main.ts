import type { BucketItem, HandlerModule, JobHandler, InputHandler } from '@life/core';

const handleMail: JobHandler = {
  type: 'handle_mail', usesModel: true, patience: 'now', label: 'Answering mail',
  async run(ctx) {
    const reply = await ctx.model.text({ prompt: `Answer: ${ctx.mail?.subject}`, fake: () => 'Fake answer from the sample helper.' });
    await ctx.send({ to: 'me', kind: 'message', subject: `Re: ${ctx.mail?.subject}`, body: reply, thread: ctx.mail?.thread_id, replyTo: ctx.mail?.id, key: 'reply' });
    return reply;
  },
};

const briefLine: JobHandler = {
  type: 'brief_line', usesModel: false, patience: 'can_wait', label: 'Writing a brief line',
  async run(ctx) { return `${(await ctx.records.list({ type: 'session' })).length} sessions logged.`; },
};

const ask: JobHandler = {
  type: 'ask', usesModel: false, patience: 'now', label: 'Asking you something',
  async run(ctx) {
    await ctx.send({ to: 'me', kind: 'action_request', name: 'question', subject: 'Did you practise?', body: 'Tell me.', actions: [{ use: 'confirm', args: { day: ctx.today() } }], key: 'ask' });
    return null;
  },
};

const later: JobHandler = {
  type: 'later', usesModel: true, patience: 'can_wait', label: 'A job that can wait',
  async run(ctx) { return ctx.model.text({ prompt: 'later', fake: () => 'done later' }); },
};

const weeklyNote: JobHandler = {
  type: 'weekly_note', usesModel: false, patience: 'now', label: 'Writing the weekly note',
  async run(ctx) { await ctx.step('Wrote the weekly note'); return ctx.today(); },
};

const ingest: InputHandler = {
  source: 'sample',
  async handle(ctx, item) {
    const i = item as { minutes?: number; at?: string };
    if (typeof i.minutes !== 'number') return { accepted: false };
    const before = (await ctx.records.list({ type: 'session' })).length;
    await ctx.records.add({ type: 'session', data: { minutes: i.minutes }, occurredAt: i.at ? Date.parse(i.at) : undefined, key: `ingest:${i.at}:${i.minutes}` });
    const after = (await ctx.records.list({ type: 'session' })).length;
    return { accepted: after > before, duplicate: after === before };
  },
};

const upload: InputHandler = {
  source: 'bucket:sample_inbox',
  async handle(ctx, item) {
    const i = item as BucketItem;
    const id = await ctx.createJob({ type: 'later', input: { file: i.file.id }, key: `upload:${i.sha256}` });
    await ctx.records.add({ type: 'upload', data: { key: i.key, file: i.file.id, sha256: i.sha256, size: i.size, job: id }, occurredAt: i.uploaded_at, key: `upload:${i.sha256}` });
    return { accepted: true };
  },
};

export const jobs: HandlerModule['jobs'] = [handleMail, briefLine, ask, later, weeklyNote];
export const inputs: HandlerModule['inputs'] = [ingest, upload];

/** Calls the pretend service each minute, but only when a test has set it up. */
export const triggers: HandlerModule['triggers'] = [{
  id: 'poll', everyMinutes: 1,
  async run(ctx) {
    if (!(await ctx.services.status('example')).ready) return;
    await ctx.services.get('example', '/ping');
  },
}];
