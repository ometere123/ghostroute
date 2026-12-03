import { NavLink } from 'react-router-dom';
import { NAV_ITEMS } from './navItems';

/** Desktop navigation. Hidden below the md breakpoint, where MobileNav is used. */
export function Navigation() {
  return (
    <nav aria-label="Primary" className="hidden md:block">
      <ul className="m-0 flex list-none items-center gap-2 p-0">
        {NAV_ITEMS.map((item) => (
          <li key={item.to}>
            <NavLink
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `inline-flex min-h-[44px] min-w-[44px] items-center gap-2 rounded-full border-2 border-inkCharcoal px-4 font-bold text-inkCharcoal no-underline ${
                  isActive ? 'bg-sunshine' : 'bg-warmCream hover:bg-sunshine'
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
