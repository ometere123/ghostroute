import { NavLink } from 'react-router-dom';
import { NAV_ITEMS } from './navItems';

/** Bottom bar for small screens. Targets are at least 44 px; the active link has aria-current. */
export function MobileNav() {
  return (
    <nav
      aria-label="Primary (mobile)"
      className="fixed inset-x-0 bottom-0 z-30 border-t-[3px] border-inkCharcoal bg-warmCream md:hidden"
    >
      <ul className="m-0 grid list-none grid-cols-3 p-0">
        {NAV_ITEMS.map((item) => (
          <li key={item.to} className="min-w-0">
            <NavLink
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex min-h-[56px] min-w-[44px] flex-col items-center justify-center gap-0.5 px-2 text-sm font-bold text-inkCharcoal no-underline ${
                  isActive ? 'bg-sunshine' : 'bg-warmCream'
                }`
              }
            >
              {item.icon}
              <span>{item.label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
