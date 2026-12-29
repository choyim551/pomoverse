import nodemailer from 'nodemailer';
import type { Logger } from 'pino';
import type { Env } from '../config/env.ts';
import { maskEmail } from './logger.ts';

export interface SendEmailLinkInput {
  to: string;
  name: string;
  url: string;
  expiresInMinutes: number;
}

export interface Mailer {
  sendVerificationEmail(input: SendEmailLinkInput): Promise<void>;
  sendPasswordResetEmail(input: SendEmailLinkInput): Promise<void>;
}

// Creates an SMTP mailer via Nodemailer for transactional auth emails without logging tokens.
export function createMailer(
  config: Pick<
    Env,
    'SMTP_HOST' | 'SMTP_PORT' | 'SMTP_SECURE' | 'SMTP_USER' | 'SMTP_PASS' | 'SMTP_FROM'
  >,
  logger: Logger,
): Mailer {
  const hasAuth = config.SMTP_USER.length > 0 && config.SMTP_PASS.length > 0;
  const transporter = nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURE,
    ...(hasAuth
      ? {
          auth: {
            user: config.SMTP_USER,
            pass: config.SMTP_PASS,
          },
        }
      : {}),
  });

  return {
    async sendVerificationEmail(input) {
      await transporter.sendMail({
        from: config.SMTP_FROM,
        to: input.to,
        subject: 'Verify your Pomoverse email address',
        text: [
          `Hi ${input.name},`,
          '',
          'Please verify your email address to activate your Pomoverse account:',
          input.url,
          '',
          `This link expires in ${input.expiresInMinutes} minutes.`,
          'If you did not create this account, you can ignore this email.',
        ].join('\n'),
        html: [
          `<p>Hi ${escapeHtml(input.name)},</p>`,
          '<p>Please verify your email address to activate your Pomoverse account:</p>',
          `<p><a href="${escapeHtml(input.url)}">Verify email address</a></p>`,
          `<p>This link expires in ${input.expiresInMinutes} minutes.</p>`,
          '<p>If you did not create this account, you can ignore this email.</p>',
        ].join(''),
      });

      logger.info({ email: maskEmail(input.to), type: 'verification' }, 'email_sent');
    },
    async sendPasswordResetEmail(input) {
      await transporter.sendMail({
        from: config.SMTP_FROM,
        to: input.to,
        subject: 'Reset your Pomoverse password',
        text: [
          `Hi ${input.name},`,
          '',
          'We received a request to reset your Pomoverse password:',
          input.url,
          '',
          `This link expires in ${input.expiresInMinutes} minutes.`,
          'If you did not request a password reset, you can ignore this email.',
        ].join('\n'),
        html: [
          `<p>Hi ${escapeHtml(input.name)},</p>`,
          '<p>We received a request to reset your Pomoverse password:</p>',
          `<p><a href="${escapeHtml(input.url)}">Reset password</a></p>`,
          `<p>This link expires in ${input.expiresInMinutes} minutes.</p>`,
          '<p>If you did not request a password reset, you can ignore this email.</p>',
        ].join(''),
      });

      logger.info({ email: maskEmail(input.to), type: 'password_reset' }, 'email_sent');
    },
  };
}

// Escapes user-provided strings before interpolating them into HTML email templates.
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
