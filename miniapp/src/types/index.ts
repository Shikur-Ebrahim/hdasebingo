export interface User {
  id: string;
  telegram_id: string;
  username: string;
  first_name: string;
  phone_number?: string;
  room_id?: string;
  main_balance: number;
  bonus_balance: number;
  role: 'admin' | 'worker' | 'agent' | 'promoter' | 'inviter' | 'user';
  inviter_commission_rate?: number;
  withdrawal_locked?: boolean;
  password_hash?: string | null;
  permissions?: Record<string, boolean>;
  total_games?: number;
  total_wins: number;
}
