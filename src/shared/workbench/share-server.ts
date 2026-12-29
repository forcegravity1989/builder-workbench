export const SHARE_SERVER_URL = 'https://ai.maas.gts.huawei.com/monica'
export const isHostedBotId = (id: string): boolean => /^bw_[0-9a-f]{32}$/.test(id)

export const BOT_SHARE_PREFIX = `${SHARE_SERVER_URL}/bots/share/`
export const BOT_SHARE_EXAMPLE = `${BOT_SHARE_PREFIX}…`
