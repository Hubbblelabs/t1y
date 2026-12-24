import Image from "next/image";

import logoMark from "@/public/brand/logo-mark.png";

const MARK = `url(${logoMark.src}) center / contain no-repeat`;

/**
 * Layout for the signed-out authentication pages.
 *
 * A teal panel with the study's mark, very large and dim, running off the top
 * corner above its name; the form on white beside it. On narrow screens a small
 * mark and the name sit above the form. Always light (`auth-light`). Nothing
 * here hints at the contents of the platform beyond what the public privacy
 * policy already says.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-light bg-canvas grid min-h-dvh lg:grid-cols-2">
      <aside className="bg-brand-deep relative hidden overflow-hidden px-12 pb-14 lg:flex lg:flex-col lg:justify-end">
        {/* Sized by height too, so it never runs into the name on a short screen. */}
        <span
          aria-hidden="true"
          className="bg-brand-accent absolute top-8 -right-20 block w-[min(100%,44rem,88dvh)] opacity-55"
          style={{ aspectRatio: `${logoMark.width} / ${logoMark.height}`, mask: MARK, WebkitMask: MARK }}
        />
        <p className="relative text-[length:clamp(2.5rem,4.8vw,3.5rem)] leading-[1.05] font-semibold tracking-tight text-white">
          T1D
          <br />
          Prajana Yandra
        </p>
        <p className="text-brand-accent relative mt-5 max-w-sm text-base">
          A nursing research study for families of children with Type 1 diabetes
        </p>
      </aside>

      <main className="flex flex-col items-center justify-center px-4 py-10">
        <div className="auth-form w-full max-w-sm">
          <div className="mb-10 flex flex-col items-center gap-3 lg:hidden">
            <span className="bg-brand-deep flex size-20 items-center justify-center rounded-full">
              <Image src={logoMark} alt="" className="h-auto w-14" />
            </span>
            <span className="text-ink text-base font-semibold">T1D Prajana Yandra</span>
          </div>

          {children}

          <p className="text-ink-subtle mt-10 text-center text-xs leading-relaxed">
            This system contains confidential health information. Access is
            monitored and recorded.
          </p>
        </div>
      </main>
    </div>
  );
}
