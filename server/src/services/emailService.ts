import nodemailer from 'nodemailer';

interface SmtpConfiguration {
  host: string;
  port: number;
  secure: boolean;
  from: string;
  user?: string;
  password?: string;
}

function getSmtpConfiguration(): SmtpConfiguration | null {
  const host = process.env.SMTP_HOST?.trim();
  if (!host) return null;

  const from = process.env.SMTP_FROM?.trim();
  const port = Number(process.env.SMTP_PORT ?? 587);
  const user = process.env.SMTP_USER?.trim();
  const password = process.env.SMTP_PASSWORD;
  const secureSetting = process.env.SMTP_SECURE?.trim();

  if (!from || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMTP configuration is incomplete.');
  }
  if (secureSetting && secureSetting !== 'true' && secureSetting !== 'false') {
    throw new Error('SMTP_SECURE must be true or false.');
  }
  if (Boolean(user) !== Boolean(password)) {
    throw new Error('SMTP authentication requires both SMTP_USER and SMTP_PASSWORD.');
  }

  return {
    host,
    port,
    secure: secureSetting === 'true' || (!secureSetting && port === 465),
    from,
    ...(user && password ? { user, password } : {}),
  };
}

function createSmtpTransport(config: SmtpConfiguration) {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    ...(config.user && config.password ? { auth: { user: config.user, pass: config.password } } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 10_000,
  });
}

export function hasSmtpConfiguration(): boolean {
  try {
    return getSmtpConfiguration() !== null;
  } catch {
    return false;
  }
}

export async function verifySmtpConnection(): Promise<void> {
    const config = getSmtpConfiguration();
    if (!config) throw new Error('SMTP is not configured.');

    const transport = createSmtpTransport(config);
    try {
      await transport.verify();
    } finally {
      transport.close();
    }
}

export async function sendPasswordRecoveryEmail(email: string, recoveryCode: string): Promise<void> {
  const config = getSmtpConfiguration();
  if (!config) throw new Error('SMTP is not configured.');

    const transport = createSmtpTransport(config);

  try {
    const info = await transport.sendMail({
      from: config.from,
      to: email,
      subject: 'MorBil POS password recovery',
      text: `Your MorBil POS recovery code is ${recoveryCode}. It expires in 15 minutes and can only be used once.`,
    });
    const recipientAccepted = info.accepted.some(
      (recipient) => recipient.toLowerCase() === email.toLowerCase()
    );
    if (!recipientAccepted) throw new Error('SMTP server did not accept the recovery recipient.');
  } finally {
    transport.close();
  }
}
