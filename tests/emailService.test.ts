// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createTransport: vi.fn(),
  sendMail: vi.fn(),
  verify: vi.fn(),
  close: vi.fn(),
}));

vi.mock('nodemailer', () => ({
  default: {
    createTransport: mocks.createTransport,
  },
}));

import {
  hasSmtpConfiguration,
  sendPasswordRecoveryEmail,
  verifySmtpConnection,
} from '../server/src/services/emailService';

describe('SMTP password recovery service', () => {
  beforeEach(() => {
    vi.stubEnv('SMTP_HOST', 'smtp.example.test');
    vi.stubEnv('SMTP_PORT', '465');
    vi.stubEnv('SMTP_SECURE', '');
    vi.stubEnv('SMTP_USER', 'mailer');
    vi.stubEnv('SMTP_PASSWORD', 'private-password');
    vi.stubEnv('SMTP_FROM', 'pos@example.test');
    mocks.createTransport.mockReset().mockReturnValue({
      sendMail: mocks.sendMail,
      verify: mocks.verify,
      close: mocks.close,
    });
    mocks.sendMail.mockReset().mockResolvedValue({ accepted: ['user@example.test'] });
    mocks.verify.mockReset().mockResolvedValue(true);
    mocks.close.mockReset();
  });

  it('uses configured TLS/auth settings and reports a resolved SMTP send', async () => {
    expect(hasSmtpConfiguration()).toBe(true);

    await sendPasswordRecoveryEmail('user@example.test', '12345678');

    expect(mocks.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.example.test',
        port: 465,
        secure: true,
        auth: { user: 'mailer', pass: 'private-password' },
      })
    );
    expect(mocks.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'pos@example.test',
        to: 'user@example.test',
        text: expect.stringContaining('12345678'),
      })
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it('rejects incomplete SMTP configuration rather than claiming delivery is configured', async () => {
    vi.stubEnv('SMTP_FROM', '');

    expect(hasSmtpConfiguration()).toBe(false);
    await expect(sendPasswordRecoveryEmail('user@example.test', '12345678')).rejects.toThrow(
      'SMTP configuration is incomplete.'
    );
    expect(mocks.createTransport).not.toHaveBeenCalled();
  });

  it('rejects SMTP responses that did not accept the recipient', async () => {
    mocks.sendMail.mockResolvedValueOnce({ accepted: [], rejected: ['user@example.test'] });

    await expect(sendPasswordRecoveryEmail('user@example.test', '12345678')).rejects.toThrow(
      'SMTP server did not accept the recovery recipient.'
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it('tests the configured SMTP connection and always closes the transport', async () => {
    await verifySmtpConnection();

    expect(mocks.verify).toHaveBeenCalledOnce();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it('does not report success when the SMTP connection check fails', async () => {
    mocks.verify.mockRejectedValueOnce(new Error('authentication failed'));

    await expect(verifySmtpConnection()).rejects.toThrow('authentication failed');
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
