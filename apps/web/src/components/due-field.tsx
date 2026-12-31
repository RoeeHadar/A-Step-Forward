'use client';

import { useEffect, useState } from 'react';

const local = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

/** A date and time in the reader's own time zone, kept as ISO. */
export function DueField({
  id,
  value,
  onChange,
  className,
}: {
  id: string;
  value: string | null;
  onChange: (iso: string | null) => void;
  className?: string;
}) {
  // The server does not know the reader's time zone, so it draws an empty field.
  const [text, setText] = useState('');
  useEffect(() => setText(value ? local(value) : ''), [value]);
  return (
    <input
      id={id}
      type="datetime-local"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(e.target.value ? new Date(e.target.value).toISOString() : null);
      }}
      className={className}
    />
  );
}
