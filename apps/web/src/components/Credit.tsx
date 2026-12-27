/** Where people write to. The build can name another address. */
export const CONTACT_EMAIL = (import.meta.env.VITE_SUPPORT_EMAIL as string | undefined) || 'congnhat@onenetlab.com';
const AUTHOR_PAGE = 'https://www.facebook.com/congnhat.02';

/** Who made the site. The words are the same in both languages. */
export const Credit = () => (
  <a href={AUTHOR_PAGE} target="_blank" rel="noopener noreferrer" className="site-credit" data-testid="site-credit">
    OneNetLab developed by <b>Công Nhất</b>
  </a>
);

export const ContactMail = () => (
  <a href={`mailto:${CONTACT_EMAIL}`} data-testid="site-contact">
    {CONTACT_EMAIL}
  </a>
);
