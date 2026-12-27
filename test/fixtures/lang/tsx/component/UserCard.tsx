import React, { lazy, useState } from 'react';
import type { User } from '../models';
import styles from './card.module.css';

const Settings = lazy(() => import('./Settings'));

export interface CardProps {
  user: User;
  onSelect?(id: string): void;
}

/** Round picture of the user. */
export const Avatar = ({ user }: CardProps) => (
  <img className={styles.avatar} src={user.avatarUrl} alt={user.name} />
);

export const MemoAvatar = React.memo(({ user }: CardProps) => <Avatar user={user} />);

export default function UserCard({ user, onSelect }: CardProps) {
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen((value) => !value);

  function handleClick() {
    onSelect?.(user.id);
    toggle();
  }

  return (
    <div className={styles.card} onClick={handleClick}>
      <Avatar user={user} />
      {open && <Settings />}
    </div>
  );
}
