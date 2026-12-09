/**
 * HP制作の事例サイト(お客様がデザインを選ぶ見本。番号=「選んだデザイン(事例番号)」)。
 * 要望: システムの中に置いて、押したら見られる(別タブ / 画面の中に埋め込み)。
 * 増やすときはここに足す(埋め込みの許可は apps/api/src/main.ts の frameSrc にも足す)。
 */
export interface HpExample {
  no: number;
  name: string;
  url: string;
}

export const HP_EXAMPLES: HpExample[] = [
  { no: 1, name: '有限会社フレックス湘南', url: 'https://flex-shonan.pages.dev/' },
  { no: 2, name: 'Beauty Bas', url: 'https://rental-salon-room.pages.dev/' },
  { no: 3, name: '合同会社N-ONE', url: 'https://n-one.pages.dev/' },
  { no: 4, name: 'Luvena', url: 'https://luvena.pages.dev/' },
  { no: 5, name: 'ほぐし処らくっと', url: 'https://hogushi-rakutto.pages.dev/' },
  { no: 6, name: 'River Field', url: 'https://river-field.pages.dev/' },
  { no: 7, name: '神降ろし鑑定エミカ', url: 'https://spiritual-emika.pages.dev/' },
  { no: 8, name: '隠れ家バー', url: 'https://bar-sample.pages.dev/' },
  { no: 9, name: 'Sports Restaurant & Bar Klass', url: 'https://barklass.com/' },
  { no: 10, name: 'まぜらーくらうん', url: 'https://mazera-clown.pages.dev/' },
  { no: 11, name: '麺魂 力組', url: 'https://chikaragumi.pages.dev/' },
  { no: 12, name: 'Coco', url: 'https://coco-lounge.pages.dev/' },
  { no: 13, name: 'Lounge 華', url: 'https://lounge-snack-hana.pages.dev/' },
  { no: 14, name: '居酒屋食堂 いしばしさん家', url: 'https://ishibashi-izakaya.pages.dev/' },
  { no: 15, name: 'ICHI 縁', url: 'https://ichi-fuji.pages.dev/' },
  { no: 16, name: 'Partire Takasago Hotel', url: 'https://partire-takasago-hotel.pages.dev/' },
  { no: 17, name: 'BAN MAI SMART', url: 'https://ban-mai-smart.pages.dev/' },
  { no: 18, name: 'AIZA TRADING LLC', url: 'https://aiza-trading.pages.dev/' },
  { no: 19, name: 'Body shop Roots', url: 'https://body-shop-roots.pages.dev/' },
  { no: 20, name: 'グランナチュール', url: 'https://grande-nature.pages.dev/' },
  { no: 21, name: 'La Peache', url: 'https://la-peache.pages.dev/' },
  { no: 22, name: 'ネイルプランニング', url: 'https://nail-planning.pages.dev/' },
  { no: 23, name: '株式会社Noah', url: 'https://noah-official.jp/' },
  { no: 24, name: '株式会社Ancore', url: 'https://ancore.pages.dev/' },
];

export const exampleLabel = (e: HpExample) => `事例${String(e.no).padStart(2, '0')}｜${e.name}`;
