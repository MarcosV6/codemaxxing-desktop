import { describe, it, expect } from 'vitest'
import { simpleParser } from 'mailparser'
import nodemailer from 'nodemailer'

describe('updated mail dependencies (local fixture, no external mail)', () => {
  it('parses a multipart HTML email with an attachment using the patched HTML parser', async () => {
    const raw = [
      'From: Example <example@example.test>', 'To: Recipient <recipient@example.test>', 'Subject: Parser fixture',
      'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="fixture"', '',
      '--fixture', 'Content-Type: text/html; charset=utf-8', '', '<p>Hello <b>Marcos</b>.</p><p><a href="https://example.test">Example</a></p>', '',
      '--fixture', 'Content-Type: text/plain; name="sample.txt"', 'Content-Disposition: attachment; filename="sample.txt"', 'Content-Transfer-Encoding: base64', '', 'dGVzdA==', '--fixture--', '',
    ].join('\r\n')
    const result = await simpleParser(raw)
    expect(result.subject).toBe('Parser fixture')
    // Multipart HTML-only messages may omit the text field; the desktop
    // falls back to stripping markup. A root HTML message exercises html-to-text.
    expect(String(result.html)).toContain('Hello <b>Marcos</b>.')
    expect(result.html).toContain('https://example.test')
    const htmlOnly = await simpleParser('Subject: HTML only\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Hello <b>Marcos</b>.</p>')
    expect(htmlOnly.text).toContain('Hello Marcos.')
    expect(result.attachments[0].filename).toBe('sample.txt')
    expect(result.attachments[0].content.toString()).toBe('test')
  })
  it('composes mail using Nodemailer without accessing a real SMTP server', async () => {
    const transport = nodemailer.createTransport({streamTransport:true, buffer:true})
    const info = await transport.sendMail({from:'sender@example.test',to:'recipient@example.test',subject:'Local fixture',text:'Hello from the test fixture'})
    expect(info.message.toString()).toContain('Subject: Local fixture')
    expect(info.message.toString()).toContain('Hello from the test fixture')
  })
})
