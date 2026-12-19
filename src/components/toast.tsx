'use client';

/*
 * Adapted from Rare UI Toast (https://www.rareui.com/components/toast).
 * MIT + Commons Clause License Condition v1.0 + Attribution
 *
 * Copyright (c) 2026 Swami Malode
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, and distribute the Software as part of an
 * application, website, or product, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * Attribution Requirement
 *
 * Any project that ships any part of the Software must credit Rare UI with a
 * visible link to https://rareui.com, placed where a visitor or user can find it,
 * such as a site footer, an about page, a credits screen or a README. The credit
 * and the copyright notice above must not be removed from the source you copied.
 *
 * Commons Clause Restriction
 *
 * You may use this Software, including for any commercial purpose, so long as you
 * do not sell, sublicense, or redistribute the components themselves, whether
 * alone, in a bundle, or as a ported version.
 *
 * No Warranty
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { useSyncExternalStore } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Check, X } from 'lucide-react';
import { Toaster as Sonner, toast as sonner } from 'sonner';

function ToastCard({ id, title, href }: { id: string | number; title: string; href?: string }) {
  return <div className="app-toast">
    <div className="app-toast-content">
      <span className="app-toast-icon" aria-hidden="true"><Check size={14}/></span>
      {href ? <Link className="app-toast-message" href={href} prefetch={false} onClick={() => sonner.dismiss(id)}>
        <span>{title}</span><ArrowUpRight size={13} aria-hidden="true"/>
      </Link> : <span className="app-toast-message">{title}</span>}
    </div>
    <button type="button" className="app-toast-close" aria-label="Dismiss notification" onClick={() => sonner.dismiss(id)}>
      <X size={14} aria-hidden="true"/>
    </button>
  </div>;
}

export function showSuccessToast(title: string, id: string, href?: string) {
  sonner.custom(toastId => <ToastCard id={toastId} title={title} href={href}/>, { id });
}

const subscribe = () => () => {};

export function Toaster() {
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  if (!mounted) return null;

  return createPortal(
    <Sonner className="app-toaster" position="bottom-right" gap={10} duration={7000}
      offset={{ bottom: 'var(--app-toast-bottom)', right: 24 }}
      mobileOffset={{ bottom: 'var(--app-toast-bottom)', left: 12, right: 12 }}
      toastOptions={{ unstyled: true }}/>,
    document.body,
  );
}
