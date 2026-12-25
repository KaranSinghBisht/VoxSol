import type { NamedAmount, NamedPay, RoleFact, StuckFact } from '../facts';
import type { Copy, HomeWords, Operation, Settled, StopWords } from './types';

const REFUSALS: Record<string, string> = {
  program_not_allowed: 'यह लेन-देन ऐसा प्रोग्राम बुलाता है जिसे यह पेज मंज़ूर नहीं करता। कुछ हस्ताक्षर नहीं हुआ।',
  fee_payer: 'शुल्क यह वॉलेट नहीं देता। कुछ हस्ताक्षर नहीं हुआ।',
  extra_signer: 'इस वॉलेट के अलावा किसी और को हस्ताक्षर करना होता। कुछ हस्ताक्षर नहीं हुआ।',
  signature_present: 'यह लेन-देन पहले से हस्ताक्षरित है। कुछ नया नहीं भेजा गया।',
  lookup_table: 'यह लेन-देन कुछ खाते lookup table में छिपाता है। कुछ हस्ताक्षर नहीं हुआ।',
  fee_too_high: 'शुल्क इस पेज की सीमा से ज़्यादा है। कुछ हस्ताक्षर नहीं हुआ।',
  compute_budget_invalid: 'compute budget ऐसा है जिसे यह पेज जाँच नहीं सकता। कुछ हस्ताक्षर नहीं हुआ।',
  malformed_transaction: 'यह लेन-देन पढ़ा नहीं जा सका। कुछ हस्ताक्षर नहीं हुआ।',
  money_elsewhere: 'पैसा या किराया किसी ऐसे खाते में जाता जो यह वॉलेट नहीं है। कुछ हस्ताक्षर नहीं हुआ।',
  transfer_not_home: 'एक टोकन ऐसे खाते में जाता जो यह वॉलेट नहीं है। कुछ हस्ताक्षर नहीं हुआ।',
  sol_not_home: 'SOL ऐसे खाते में जाता जो यह वॉलेट नहीं है। कुछ हस्ताक्षर नहीं हुआ।',
  rent_not_home: 'टोकन खाते का किराया ऐसे खाते में जाता जो यह वॉलेट नहीं है। कुछ हस्ताक्षर नहीं हुआ।',
  simulation_failed: 'नोड ने इसे चलाया और यह असफल रहा। कुछ हस्ताक्षर नहीं हुआ।',
  simulation_unavailable: 'नोड इसे चला नहीं सका। कुछ हस्ताक्षर नहीं हुआ।',
  config_missing: 'नतीजे में allowance खाता नहीं था। कुछ हस्ताक्षर नहीं हुआ।',
  nothing_to_do: 'करने को कुछ नहीं है।',
  chain_unavailable: 'नोड ने जवाब नहीं दिया। किसी नई चीज़ पर हस्ताक्षर नहीं हुआ।',
  wallet_rejected: 'वॉलेट ने हस्ताक्षर नहीं किया। कुछ नहीं भेजा गया।',
  wallet_unsure:
    'वॉलेट ने गड़बड़ी बताई या हस्ताक्षर नहीं लौटाया, इसलिए यह पेज नहीं जानता कि वॉलेट ने इस पर हस्ताक्षर करके इसे भेजा या नहीं। हो सकता है यह पूरा हो गया हो, और हो सकता है न हुआ हो। वॉलेट की गतिविधि देखें। अगर दो मिनट बाद भी वहाँ कुछ न हो, तो इसका समय निकल चुका है: फिर से देखें, फिर एक बार और कोशिश करें। तब तक allowance को चालू मानें।',
  maybe_sent:
    'आपके वॉलेट ने इस पर हस्ताक्षर किया और इस पेज ने इसे भेजने की कोशिश की, पर नोड से साफ़ जवाब नहीं मिला। हो सकता है यह पूरा हो गया हो, और हो सकता है न हुआ हो। इसका हस्ताक्षर किसी Solana explorer में खोजें। अगर दो मिनट बाद भी वह वहाँ न मिले, तो इसका समय निकल चुका है और यह पूरा नहीं होगा: फिर से देखें, फिर एक बार और कोशिश करें। तब तक allowance को चालू मानें।',
  wallet_unsupported: 'यह वॉलेट Solana mainnet पर हस्ताक्षर नहीं कर सकता।',
  rpc_rejected: 'यह नोड पता इस्तेमाल नहीं हो सकता। https लिखें, और उसमें पासवर्ड न हो।',
  message_changed: 'हस्ताक्षरित लेन-देन वही नहीं है जिसकी जाँच हुई थी। उसे नहीं भेजा गया।',
  unavailable: 'इस पर हस्ताक्षर नहीं हो सकता। कुछ नया नहीं भेजा गया।',
  role_remains: 'जो भूमिका हटनी चाहिए थी, वह रह जाती। कुछ हस्ताक्षर नहीं हुआ।',
  role_removed: 'एक ऐसी भूमिका हटती जिसे इस काम ने नहीं कहा था। कुछ हस्ताक्षर नहीं हुआ।',
  role_changed: 'एक भूमिका बदलती जिसे यह काम नहीं बदलता। कुछ हस्ताक्षर नहीं हुआ।',
  unexpected_tokens: 'ऐसे टोकन हिलते जिन्हें यह काम मंज़ूर नहीं करता। कुछ हस्ताक्षर नहीं हुआ।',
  unexpected_lamports: 'ऐसा SOL हिलता जिसे यह काम मंज़ूर नहीं करता। कुछ हस्ताक्षर नहीं हुआ।',
  invalid_expected: 'जाँच इस योजना से मेल नहीं खा सकी। कुछ हस्ताक्षर नहीं हुआ।',
  account_not_observed: 'नोड ने एक खाता छोड़ दिया जिसकी जाँच को ज़रूरत है। कुछ हस्ताक्षर नहीं हुआ।',
  wallet_below_rent: 'allowance वॉलेट अपने किराए से नीचे रह जाता। कुछ हस्ताक्षर नहीं हुआ।',
  authority_changed: 'किसी खाते का मालिक बदल जाता। कुछ हस्ताक्षर नहीं हुआ।',
  wrong_amount: 'राशि वह नहीं है जो योजना में थी। कुछ हस्ताक्षर नहीं हुआ।',
  inner_program:
    'यह लेन-देन allowance के अंदर ऐसा प्रोग्राम चलाएगा जिसे यह पेज मंज़ूर नहीं करता। कुछ हस्ताक्षर नहीं हुआ।',
  instruction_not_allowed: 'इस लेन-देन में ऐसा निर्देश है जिसे यह पेज मंज़ूर नहीं करता। कुछ हस्ताक्षर नहीं हुआ।',
  wrong_network:
    'यह नोड Solana mainnet नहीं है। कृपया आप mainnet का पता लिखें। allowance के बारे में कुछ नहीं माना गया।',
  unconfirmed: 'PublicNode से इसकी पुष्टि नहीं हो सकी। कृपया आप allowance को चालू मानें।',
  config_changed: 'allowance इस पेज के पढ़ने के बीच बदल गई। कृपया आप फिर से देखें। कुछ हस्ताक्षर नहीं हुआ।',
};

const STAYS: Record<string, string> = {
  account: 'allowance खाता रहता है।',
  rent: 'allowance वॉलेट उतना SOL रखता है जितना किराए के लिए चाहिए।',
  token_rent: 'कुछ टोकन खाते खुले रहते हैं, इसलिए उनका किराया वहीं रहता है।',
  wrapped: 'wrapped SOL वैसे ही रहता है।',
  other: 'जिन टोकन को यह पेज नहीं गिनता, वे allowance में रहते हैं।',
};

function list(items: readonly string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} और ${items.at(-1) ?? ''}`;
}

function rolePowers(role: RoleFact): string {
  const parts: string[] = [];
  if (role.programs.length > 0) parts.push(`यह ${list(role.programs)} को बुला सकता है।`);
  if (role.tokens.length > 0) {
    const amounts = role.tokens.map((token) => `${token.amount} ${token.name}`);
    parts.push(`यह अभी ${list(amounts)} तक खर्च कर सकता है।`);
  }
  if (role.manage) parts.push('यह बदल सकता है कि किसे अनुमति है।');
  if (parts.length === 0) return `भूमिका ${String(role.id)} में ऐसा खर्च नहीं है जिसे यह पेज पढ़ सके।`;
  return parts.join(' ');
}

function roleLine(role: RoleFact): string {
  if (role.root) return `भूमिका ${String(role.id)} इस वॉलेट की कुंजी है। रोकना इसे नहीं हटाता।`;
  if (role.all) {
    return `भूमिका ${String(role.id)} वह सब कर सकती है जो यह allowance कर सकता है। रोकना इसे हटा सकता है।`;
  }
  return `भूमिका ${String(role.id)} इस वॉलेट की कुंजी नहीं है। ${rolePowers(role)} रोकना इसे हटा सकता है।`;
}

function holdingLine(kind: 'sol' | 'token' | 'wrapped', amount: NamedAmount, rent: string): string {
  if (kind === 'sol') {
    return `allowance वॉलेट में SOL: ${amount.amount}। किराए के लिए ${rent} SOL रहना ज़रूरी है।`;
  }
  if (kind === 'wrapped') return `wrapped SOL: ${amount.amount}।`;
  return `${amount.name}: ${amount.amount}।`;
}

function stuckLine(stuck: StuckFact): string {
  if (stuck.reason === 'frozen') return `${stuck.amount} ${stuck.name} जमा है और हिल नहीं सकता।`;
  return `${stuck.amount} ${stuck.name} हिल नहीं सकता, क्योंकि यह वॉलेट उसे ले नहीं सकता।`;
}

function stopWords(words: StopWords): string {
  const removed = words.removed.map(String);
  const kept = words.kept.map(String);
  const more = words.moreRemain ? ' और भूमिकाएँ बची हैं। फिर से देखें और एक बार और रोकें।' : '';
  return `यह भूमिका ${list(removed)} हटाता है। भूमिका ${list(kept)} रहती है। नेटवर्क शुल्क ${words.feeSol} SOL है, और यह वॉलेट देता है। इसके अलावा पैसा नहीं हिलता।${more} जब तक आप पुष्टि न करें, कुछ हस्ताक्षर नहीं होता।`;
}

function homeMoney(words: HomeWords): string {
  const parts = words.tokens.map((token) => `${token.amount} ${token.name}`);
  if (words.wrappedSol !== null) parts.push(`wrapped SOL से ${words.wrappedSol} SOL`);
  if (words.sol !== null) parts.push(`${words.sol} SOL`);
  if (parts.length === 0) return 'गिना हुआ पैसा नहीं हिलता।';
  return `यह ${list(parts)} इस वॉलेट में लाता है।`;
}

function homeWords(words: HomeWords): string {
  const opens = words.opens.map((open) => `${open.name} खाता खोलने के लिए ${open.amount} SOL`);
  const openText = opens.length === 0 ? '' : ` यह वॉलेट ${list(opens)} देता है।`;
  const stays = words.stays.map((stay) => STAYS[stay] ?? '').filter((line) => line.length > 0);
  const blocked = words.claimerBlocked
    ? ' टोकन खातों का किराया रहता है, क्योंकि वह किसी और खाते में जाता।'
    : '';
  return `${homeMoney(words)} नेटवर्क शुल्क ${words.feeSol} SOL है।${openText} ${stays.join(' ')}${blocked} जब तक आप पुष्टि न करें, कुछ हस्ताक्षर नहीं होता।`;
}

function following(operation: Operation, signature: string): string {
  const what = operation === 'stop' ? 'रोक' : 'पैसा घर लाना';
  return `${what} भेज दिया गया है। हस्ताक्षर ${signature}। इस पेज ने इसे अभी अंतिम होते नहीं देखा, इसलिए allowance को अभी चालू माना जा रहा है।`;
}

function settled(operation: Operation, verdict: Settled, signature: string, node: string): string {
  const what = operation === 'stop' ? 'रोक' : 'पैसा घर लाना';
  if (verdict === 'final') {
    return `यह ${what} ${node} पर अंतिम है। हस्ताक्षर ${signature}। नीचे वही है जो नोड अब बताता है।`;
  }
  if (verdict === 'failed') {
    return `यह ${what} लग गया और असफल रहा। हस्ताक्षर ${signature}। इससे allowance में कुछ नहीं बदला, इसलिए allowance को चालू मानें।`;
  }
  return `नोड को हस्ताक्षर ${signature} नहीं मिला, और यह blockhash अब नई प्रति नहीं बैठा सकता। यह लग चुका हो सकता है। वॉलेट जाँचें, फिर allowance फिर से देखें। जब तक खाता बदलाव न दिखाए, allowance को चालू माना जाता है।`;
}

function maybeSent(signature: string): string {
  return `${REFUSALS['maybe_sent'] ?? ''} हस्ताक्षर ${signature}।`;
}

function finalAlone(origin: string, signature: string): string {
  return `यह केवल ${origin} पर अंतिम है। दूसरी जाँच इसकी पुष्टि नहीं कर सकी। हस्ताक्षर ${signature}। कृपया आप allowance को चालू मानें।`;
}

export const hi: Copy = {
  title: 'VoxSol आपातकाल',
  intro:
    'यह पेज AI की allowance रोकता है और पैसा आपके वॉलेट में वापस लाता है। यह VoxSol के सर्वर को नहीं बुलाता। हस्ताक्षर आपके वॉलेट में होता है। कुछ सहेजा नहीं जाता।',
  nodeLabel: 'नोड',
  nodeHint: 'खाली छोड़ने पर PublicNode चलता है। चिपकाया पता https का होना चाहिए। यह इसी टैब में रहता है।',
  connect: 'वॉलेट जोड़ें',
  find: 'allowance देखें',
  stop: 'रोकें',
  home: 'पैसा घर लाएँ',
  sign: 'हस्ताक्षर करें और भेजें',
  lookAgain: 'फिर से देखें',
  language: 'English',
  checking: 'जाँच हो रही है। अभी कुछ हस्ताक्षर नहीं हुआ।',
  signing:
    'आपका वॉलेट हस्ताक्षर माँग रहा है। आपकी मंज़ूरी के बाद इसे भेजा जाता है। अगर मंज़ूरी के दो मिनट बाद भी यही लिखा रहे, तो फिर से कोशिश करने से पहले वॉलेट की गतिविधि देखें।',
  none: (node) => `${node} पर इस वॉलेट की कोई allowance नहीं मिली जिसमें भूमिका या पैसा हो।`,
  solo: (origin) => `PublicNode इसकी पुष्टि नहीं कर सका। कृपया आप जो देख रहे हैं उसे केवल ${origin} से मानें।`,
  framed: 'यह पेज किसी और पेज के अंदर खुला है। कृपया आप इसे सीधे खोलें।',
  holdingsUnknown: 'यह allowance क्या रखता है, वह पढ़ा नहीं जा सका। पैसे के बारे में कुछ माना नहीं गया।',
  unexpectedAccount: 'यहाँ एक खाता ऐसा है जिसे यह पेज नहीं हिलाएगा।',
  pickWallet: 'एक वॉलेट चुनें।',
  noWallet: 'कोई वॉलेट नहीं मिला। Phantom, Solflare या Backpack खोलें, फिर यह पेज फिर से खोलें।',
  pickAccount: 'वह खाता चुनें जिसके पास allowance है।',
  connected: (name, address) => `${name} जुड़ा है, ${address}।`,
  nodeUsing: (origin) => `${origin} इस्तेमाल हो रहा है।`,
  roleLine,
  holdingLine,
  stuckLine,
  unreadable: (count) =>
    count === 1
      ? 'allowance पते पर एक खाता पढ़ा नहीं जा सका। उसके बारे में कुछ माना नहीं गया।'
      : `allowance पतों पर ${String(count)} खाते पढ़े नहीं जा सके। उनके बारे में कुछ माना नहीं गया।`,
  stopWords,
  homeWords,
  refusal: (code) =>
    REFUSALS[code] ?? REFUSALS['unavailable'] ?? 'इस पर हस्ताक्षर नहीं हो सकता। कुछ नया नहीं भेजा गया।',
  following,
  settled,
  maybeSent,
  finalAlone,
  contactLine: (contact: NamedPay) =>
    `यह ${contact.to} को अभी ${contact.amount} ${contact.name} तक दे सकता है।`,
};
