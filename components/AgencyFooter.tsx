import Link from "next/link";

export default function AgencyFooter() {
  const year = new Date().getFullYear();
  const phone = process.env.NEXT_PUBLIC_CONTACT_PHONE?.trim();
  const phoneHref = phone ? `tel:${phone.replace(/[^\d+]/g, "")}` : null;

  return (
    <footer className="agency-footer" aria-label="Bylance Technologies credits">
      <div className="agency-footer-top">
        <Link className="agency-brand" href="/" aria-label="Uncooked home">
          <img src="/brand/uncooked-icon-dark.png" alt="" width="40" height="40" />
          <span>
            <strong>Uncooked</strong>
            <small>From cooked to booked.</small>
          </span>
        </Link>
        <p className="agency-copy">
          <strong>&copy; {year} Bylance Technologies.</strong> Uncooked is a product of Bylance Technologies.
        </p>
      </div>
      <div className="agency-links" aria-label="Contact Bylance Technologies">
        <a href="mailto:bylancetechnologies@gmail.com" aria-label="Email Bylance Technologies">
          bylancetechnologies@gmail.com
        </a>
        {phoneHref && phone ? (
          <a href={phoneHref} aria-label={`Call Bylance Technologies at ${phone}`}>
            {phone}
          </a>
        ) : null}
        <a href="https://x.com/BylanceTech" target="_blank" rel="noopener noreferrer" aria-label="Bylance Technologies on X">
          @BylanceTech
        </a>
      </div>
    </footer>
  );
}
