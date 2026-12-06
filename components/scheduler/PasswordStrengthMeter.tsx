'use client';

import { evaluatePasswordStrength, STUDENT_PASSWORD_LENGTH } from '@/lib/student-validation';

type Props = {
  password: string;
  id?: string;
};

export default function PasswordStrengthMeter({ password, id }: Props) {
  const info = evaluatePasswordStrength(password);
  const activeBars =
    password.length === 0 ? 0 : info.tone === 'red' ? 1 : info.tone === 'yellow' ? 2 : 3;

  return (
    <div id={id} className="pw-meter" aria-live="polite">
      <div className="pw-meter-bars" role="presentation">
        <span className="pw-bar" data-active={activeBars >= 1 ? 'true' : 'false'} data-tone={info.tone} />
        <span className="pw-bar" data-active={activeBars >= 2 ? 'true' : 'false'} data-tone={info.tone} />
        <span className="pw-bar" data-active={activeBars >= 3 ? 'true' : 'false'} data-tone={info.tone} />
      </div>
      <div className="pw-meter-meta">
        <span className="pw-meter-label" data-tone={password.length === 0 ? 'empty' : info.tone}>
          قوة كلمة السر: {password.length === 0 ? 'بانتظار الإدخال' : info.label}
        </span>
        <span className="tabular-nums text-xs text-slate-400">
          {info.charCount}/{STUDENT_PASSWORD_LENGTH}
        </span>
      </div>
      <p className="field-hint text-xs">{info.hint}</p>
    </div>
  );
}
