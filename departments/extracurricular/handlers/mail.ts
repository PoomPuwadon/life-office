// Job types: turn an input into records, jobs and mail. Every unit has two by
// default (`handle_mail` and `brief_line`); define them here to change them.

import type { HandlerModule, JobHandler } from '@life/core';

const handleMail: JobHandler = {
  type: 'handle_mail',
  usesModel: false,
  patience: 'now',
  label: 'Filing mail',
  async run(ctx) {
    // Handled mail, with its attachments, is stored in memory by the core.
    await ctx.step(`Filed "${ctx.mail?.subject ?? 'mail'}"${ctx.mail?.files.length ? ` with ${ctx.mail.files.length} attachment(s)` : ''}`);
    return null;
  },
};

const briefLine: JobHandler = {
  type: 'brief_line',
  usesModel: false,
  patience: 'can_wait',
  label: 'Writing a brief line',
  // Return one line. The core mails it back to the chief of staff.
  async run() {
    return 'Nothing to report.';
  },
};

export const jobs: HandlerModule['jobs'] = [handleMail, briefLine];
