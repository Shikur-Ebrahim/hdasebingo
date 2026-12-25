import { supabase } from './supabase';
import { User } from '../types';

const HDASE_OFFICIAL_ROOM_ID = 'd7c9114a-e112-426f-8f9b-13c00050279c';

export async function upsertUser(
  telegramId: string,
  username: string,
  firstName: string,
  inviterId?: string,
  explicitRoomId?: string,
  socialCampaignCode?: number
): Promise<User> {
  // Increment social campaign click count best-effort if a campaign code was supplied
  if (socialCampaignCode && socialCampaignCode > 0) {
    try {
      const { data: camp } = await supabase
        .from('social_media_campaigns')
        .select('id, clicks_count')
        .eq('code', socialCampaignCode)
        .maybeSingle();
      if (camp) {
        await supabase
          .from('social_media_campaigns')
          .update({ clicks_count: Number(camp.clicks_count || 0) + 1 })
          .eq('id', camp.id);
      }
    } catch {}
  }
  // Resolve inviter UUID if inviterId was provided (could be telegram_id or UUID)
  let resolvedInviterUuid: string | null = null;
  let resolvedRoomId: string | undefined = explicitRoomId;

  if (inviterId) {
    const cleanRef = inviterId.replace('ref_', '').trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanRef);
    const { data: inviterUser } = await (isUuid
      ? supabase.from('users').select('id, telegram_id, room_id, role').eq('id', cleanRef).maybeSingle()
      : supabase.from('users').select('id, telegram_id, room_id, role').eq('telegram_id', cleanRef).maybeSingle()
    );
    if (inviterUser?.id && String(inviterUser.telegram_id) !== String(telegramId)) {
      resolvedInviterUuid = inviterUser.id;
      if ((inviterUser as any).role === 'inviter') {
        // Users invited by an Inviter always open the Official HDASE BINGO Room
        resolvedRoomId = HDASE_OFFICIAL_ROOM_ID;
      } else if (!resolvedRoomId && inviterUser.room_id) {
        // Inherit the inviter's room so friends play in the same room!
        resolvedRoomId = inviterUser.room_id;
      }
    } else if (isUuid) {
      resolvedInviterUuid = cleanRef;
    }
  }

  const { data: existing } = await supabase.from('users').select('*').eq('telegram_id', telegramId).maybeSingle();
  
  if (existing) {
    if (existing.status === 'inactive') {
      throw new Error('ACCOUNT_INACTIVE');
    }

    const updatePayload: any = { username, first_name: firstName };
    
    // If the user was explicitly invited to a specific room (via invite link), update to that room.
    // If user already has a previous room, NEVER overwrite it with the default official room!
    if (resolvedRoomId && resolvedRoomId !== HDASE_OFFICIAL_ROOM_ID) {
      updatePayload.room_id = resolvedRoomId;
    } else if (!existing.room_id) {
      // ONLY set room if user has NO room assigned (null): default to official HDASE BINGO room!
      // If user already has a room (from PWA or prior room), keep it as is!
      updatePayload.room_id = resolvedRoomId || HDASE_OFFICIAL_ROOM_ID;
    }

    // STRICT FIRST-TIME ATTRIBUTION: Only brand-new users (not already registered in users table)
    // can be linked to an inviter. Users who already started the bot/app before must NEVER be
    // retroactively assigned an inviter_id when clicking an invite link later.
    if (!existing.social_campaign_code && socialCampaignCode && socialCampaignCode > 0) {
      updatePayload.social_campaign_code = socialCampaignCode;
    }

    const { data, error } = await supabase
      .from('users')
      .update(updatePayload)
      .eq('telegram_id', telegramId)
      .select().single();
    if (error) {
      delete updatePayload.room_id;
      delete updatePayload.social_campaign_code;
      const fb = await supabase.from('users').update(updatePayload).eq('telegram_id', telegramId).select().single();
      if (fb.error) throw fb.error;
      return fb.data as User;
    }
    return data as User;
  } else {
    // New user
    const { data: settingRow } = await supabase.from('settings').select('value').eq('key', 'welcome_bonus_amount').maybeSingle();
    const welcomeBonus = settingRow && !isNaN(Number(settingRow.value)) ? Number(settingRow.value) : 0;

    const insertPayload: any = {
      telegram_id: telegramId,
      username,
      first_name: firstName,
      inviter_id: resolvedInviterUuid || null,
      main_balance: 0,
      bonus_balance: welcomeBonus,
      // If invited to a room, use that room; otherwise default to official HDASE BINGO room!
      room_id: resolvedRoomId || HDASE_OFFICIAL_ROOM_ID,
    };
    if (socialCampaignCode && socialCampaignCode > 0) {
      insertPayload.social_campaign_code = socialCampaignCode;
    }

    const { data, error } = await supabase
      .from('users')
      .insert(insertPayload)
      .select().single();
    if (error) {
      delete insertPayload.room_id;
      delete insertPayload.social_campaign_code;
      const fb = await supabase.from('users').insert(insertPayload).select().single();
      if (fb.error) throw fb.error;
      return fb.data as User;
    }
    return data as User;
  }
}
