/**
 * What Sarvam's Saaras v4 wrote on 24 Dec 2026 for commands spoken by
 * Sarvam's own voices, in the modes the app asks for
 * (apps/web/src/features/voice/README.md, "Which mode"), and what the app
 * makes of each. One line each: what was said, what was written, what was
 * wanted, and what the app reads instead where that differs. "nothing"
 * means a command that must not be acted on. People will be heard less well
 * than these voices: this holds the reading still, not the hearing.
 */

/** The people saved, all in English letters. */
export const SAVED = ['Mummy', 'Papa', 'Rahul', 'Didi', 'Priya', 'Karan', 'Neha', 'Ankit'];

/** On the Hindi page: `translit`, `hi-IN`. */
export const ON_THE_HINDI_PAGE = `
मम्मी को पांच सौ रुपये भेज दीजिए | Mummy ko paanch sau rupaye bhej dijiye. | send Mummy USDC 500 inr
मम्मी को पांच सौ रुपये भेज दीजिएगा | Mummy ko paanch sau rupaye bhej dijiyega. | send Mummy USDC 500 inr
मम्मी को पांच सौ रुपये भेजिए | Mummy ko paanch sau rupaye bhejiye. | send Mummy USDC 500 inr
मम्मी को पांच सौ रुपये भेजने हैं | Mummy ko paanch sau rupaye bhejne hain. | send Mummy USDC 500 inr
मम्मी के लिए पांच सौ रुपये भेजो | Mummy ke liye paanch sau rupaye bhejo. | send Mummy USDC 500 inr
कृपया मम्मी को पांच सौ रुपये भेजें | Kripya Mummy ko paanch sau rupaye bhejen. | send Mummy USDC 500 inr
अभी मम्मी को पांच सौ रुपये भेज दो | Abhi Mummy ko paanch sau rupaye bhej do. | send Mummy USDC 500 inr
मुझे मम्मी को पांच सौ रुपये भेजने हैं | Mujhe Mummy ko paanch sau rupaye bhejne hain. | send Mummy USDC 500 inr
ज़रा मम्मी को सौ रुपये भेज देना | Zara Mummy ko sau rupaye bhej dena. | send Mummy USDC 100 inr
मम्मी जी को पांच सौ रुपये दे दो | Mummy ji ko paanch sau rupaye de do. | send Mummy USDC 500 inr
मम्मी को पांच सौ रुपये ट्रांसफर करो | Mummy ko paanch sau rupaye transfer karo. | send Mummy USDC 500 inr
मम्मी को पांच सौ रुपये ट्रांसफर कर दीजिए | Mummy ko paanch sau rupaye transfer kar dijiye. | send Mummy USDC 500 inr
मम्मी को बीस डॉलर के यूएसडीसी भेजो | Mummy ko bees dollar ke USDC bhejo. | send Mummy USDC 20 usd
मम्मी को पांच सौ रुपये का यूएसडीटी भेजो | Mummy ko paanch sau rupaye ka USDT bhejo. | send Mummy USDT 500 inr
मम्मी को ज़ीरो पॉइंट पांच सोल भेजो | Mummy ko zero point paanch sol bhejo. | send Mummy SOL 0.5 token
मम्मी को शून्य दशमलव एक सोल भेजो | Mummy ko shunya dashamlav ek sol bhejo. | send Mummy SOL 0.1 token
मम्मी को डेढ़ सोल भेजो | Mummy ko dedh sol bhejo. | send Mummy SOL 1.5 token
मम्मी को सवा लाख रुपये भेजो | Mummy ko sawa lakh rupaye bhejo. | send Mummy USDC 125000 inr
दो सोल को यूएसडीसी में बदल दो | Do SOL ko USDC mein badal do. | swap SOL USDC 2 token
दस यूएसडीसी का सोल ले लो | Das USD ki ka SOL le lo. | swap USDC SOL 10 token | swap USDC SOL 10 usd
पांच यूएसडीसी से सोल खरीद लो | Paanch USDC se SOL khareed lo. | swap USDC SOL 5 token
एक सोल बेच दो | Ek SOL bech do. | swap SOL USDC 1 token
एक सोल बेचकर यूएसडीसी ले लो | Ek sol bechkar USDC le lo. | swap SOL USDC 1 token | refused: not_understood
दस यूएसडीटी को यूएसडीसी में कन्वर्ट करो | Das USDT ko USDC mein convert karo. | swap USDT USDC 10 token
पांच यूएसडीसी सोल में स्वैप करो | Paanch USDC Sol mein swap karo. | swap USDC SOL 5 token
सौ रुपये के यूएसडीसी को सोल में बदलिए | Sau rupaye ke USDC ko SOL mein badliye. | swap USDC SOL 100 inr
सोल की कीमत क्या है | Sol ki keemat kya hai? | price SOL
सोल का रेट बताओ | Sol ka rate batao. | price SOL
सोल का दाम कितना है | Sol ka daam kitna hai? | price SOL
अभी सोल कितने का है | Abhi SOL kitne ka hai? | price SOL
मेरा पोर्टफोलियो दिखाओ | Mera portfolio dikhao. | portfolio
मेरे वॉलेट में कितने पैसे हैं | Mere wallet mein kitne paise hain? | portfolio
मेरे पास कितने यूएसडीसी हैं | Mere paas kitne USDC hain? | portfolio
बैलेंस दिखाइए | Balance dikhaiye. | portfolio
रद्द कर दो | Radd kar do. | cancel
रहने दो | Rehne do. | cancel
रुको | Ruko. | cancel
मत भेजो | Mat bhejo. | cancel
कैंसल करो | Cancel karo. | cancel
छोड़ दो | Chhod do. | cancel
मम्मी को पैसे भेजो | Mummy ko paise bhejo. | nothing | refused: needs_amount
मम्मी और पापा को सौ रुपये भेजो | Mummy aur Papa ko sau rupaye bhejo. | nothing | refused: ambiguous
कल मम्मी को सौ रुपये भेजना | Kal Mummy ko sau rupaye bhejna. | nothing | refused: unsupported_action
मम्मी को सौ रुपये मत भेजो | Mummy ko sau rupaye mat bhejo. | nothing | cancel
क्या मैं मम्मी को सौ रुपये भेज दूं | Kya main Mummy ko sau rupaye bhej doon? | nothing | refused: unsupported_action
सारा सोल बेच दो | Sara sol bhej do. | nothing | refused: unknown_contact
मम्मी को पांच सौ भेजो | Mummy ko paanch sau bhejo. | nothing | refused: ambiguous
कृपया मम्मी को पांच सौ रुपये भेजें | Kripya Mummy ko paanch sau rupaye bhejein. | send Mummy USDC 500 inr
अभी मम्मी को पांच सौ रुपये भेज दो | Abhi Mummy ko paanch sau rupaye bhej doon? | send Mummy USDC 500 inr | refused: unsupported_action
मम्मी को बीस डॉलर के यूएसडीसी भेजो | Mummy ko bees dollar ke USDT bhejo. | send Mummy USDC 20 usd | send Mummy USDT 20 usd
मम्मी को डेढ़ सोल भेजो | Mummy ko dead soul bhejo. | send Mummy SOL 1.5 token | refused: needs_amount
मम्मी को सवा लाख रुपये भेजो | Mummy ko sava lakh rupaye bhejo. | send Mummy USDC 125000 inr
दस यूएसडीसी का सोल ले लो | Das USDC ka SOL le lo. | swap USDC SOL 10 token
एक सोल बेच दो | Ek SOL base do. | swap SOL USDC 1 token | refused: unknown_contact
एक सोल बेचकर यूएसडीसी ले लो | Ek SOL bechkar USDT le lo. | swap SOL USDC 1 token | refused: not_understood
पांच यूएसडीसी सोल में स्वैप करो | Paanch USDC Soul mein swap karo. | swap USDC SOL 5 token | refused: ambiguous
सोल का रेट बताओ | Sol ka red batao. | price SOL | refused: not_understood
मेरे पास कितने यूएसडीसी हैं | Mere paas kitne U S D C hain? | portfolio
सारा सोल बेच दो | Sara sol bech do. | nothing | refused: needs_amount
मुझे मम्मी को पांच सौ रुपये भेजने हैं | Mujhe mummy ko paanch sau rupaye bhejne hain. | send Mummy USDC 500 inr
मम्मी को दो हज़ार रुपये भेजो | Mummy ko do hazaar rupaye bhejo. | send Mummy USDC 2000 inr
पापा को ढाई सौ रुपये भेज दो | Papa ko dhai sau rupaye bhej do. | send Papa USDC 250 inr
राहुल को पचास रुपये दे दो | Rahul ko pachaas rupaye de do. | send Rahul USDC 50 inr
सौ रुपये मम्मी को भेजना है | Sau rupaye mummy ko bhejna hai. | send Mummy USDC 100 inr
एक हज़ार रुपये का सोल खरीद लो | Ek hazaar rupaye ka SOL khareed lo. | swap USDC SOL 1000 inr
पांच सौ रुपये का सोल ले लो | Paanch sau rupaye ka SOL le lo. | swap USDC SOL 500 inr
प्रिया को दस रुपये भेजिए | Priya ko das rupaye bhejiye. | send Priya USDC 10 inr
नेहा को डेढ़ सौ रुपये भेजो | Neha ko dedh sau rupaye bhejo. | send Neha USDC 150 inr
मम्मी को बीस हज़ार रुपये भेज दो | Mummy ko bees hazaar rupaye bhej do. | send Mummy USDC 20000 inr
करण को तीन सौ रुपये का यूएसडीसी भेजो | Karan ko teen sau rupaye ka USDC bhejo. | send Karan USDC 300 inr
दीदी को सात सौ रुपये भेजना | Didi ko saat sau rupaye bhejna. | send Didi USDC 700 inr
राहुल को दस डॉलर भेजो | Rahul ko das dollar bhejo. | send Rahul USDC 10 usd
मम्मी को बीस डॉलर भेजने हैं | Mummy ko bees dollar bhejne hain. | send Mummy USDC 20 usd
अभी पापा को पांच डॉलर भेज दो | Abhi Papa ko paanch dollar bhej do. | send Papa USDC 5 usd
सौ डॉलर का सोल खरीदो | Sau dollar ka SOL khareedo. | swap USDC SOL 100 usd
मम्मी को पांच यूएसडीसी भेजो | Mummy ko paanch USDC bhejo. | send Mummy USDC 5 token
मम्मी को पांच यूएसडीटी भेजो | Mummy ko paanch USDT bhejo. | send Mummy USDT 5 token
पापा को ज़ीरो पॉइंट दो सोल भेजो | Papa ko zero point do sol bhejo. | send Papa SOL 0.2 token
दस यूएसडीसी का सोल ले लो | Das USDC ka Sol le lo. | swap USDC SOL 10 token
सौ रुपये मम्मी को भेजना है | Sau rupaye Mummy ko bhejna hai. | send Mummy USDC 100 inr
दस यूएसडीसी का सोल ले लो | Das USD ka SOL le lo. | swap USDC SOL 10 token | swap USDC SOL 10 usd
मम्मी को बीस हज़ार रुपये भेज दो | Mummy ko bees hazaar rupaye bhej doon? | send Mummy USDC 20000 inr | refused: unsupported_action
प्रिया को दस रुपये भेजिए | Kriya ko das rupaye bhejiye. | send Priya USDC 10 inr | refused: unknown_contact
Send five hundred rupees to Mummy | Send five hundred rupaye to Mummy. | send Mummy USDC 500 inr
Please send five hundred rupees to Mummy | Please send five hundred rupaye to Mummy. | send Mummy USDC 500 inr
Send Mummy five hundred rupees | Send mummy five hundred rupaye. | send Mummy USDC 500 inr
Pay Rahul ten dollars | Pay Rahul ten dollars. | send Rahul USDC 10 usd
Send twenty rupees to Papa | Send bees rupaye to Papa. | send Papa USDC 20 inr
Send half a USDC to Neha | Send half a USDC to Neha. | send Neha USDC 0.5 token
Transfer two USDC to Karan | Transfer to USDC to Karan. | send Karan USDC 2 token | refused: needs_amount
Give Priya one hundred rupees | Give Priya one hundred rupaye. | send Priya USDC 100 inr
Send zero point zero one SOL to Mummy | Send zero point zero one S O L to mummy. | send Mummy SOL 0.01 token
Send one thousand five hundred rupees to Papa | Send one thousand five hundred rupaye to Papa. | send Papa USDC 1500 inr
Send one lakh rupees to Mummy | Send one lakh rupees to Mummy. | send Mummy USDC 100000 inr
Send two point five USDC to Rahul | Send two point five USDC to Rahul. | send Rahul USDC 2.5 token
Swap one USDC to SOL | Swap one USDC to SOL. | swap USDC SOL 1 token
Swap ten dollars of SOL to USDC | Swap ten dollars of SOL to USDC. | swap SOL USDC 10 usd
Convert five USDC into SOL | Convert five USDC into SOL. | swap USDC SOL 5 token
Buy SOL with twenty USDC | Buy SOL with twenty USDC. | swap USDC SOL 20 token
Sell one SOL | Cell one S O L. | swap SOL USDC 1 token | refused: not_understood
Sell two SOL for USDC | Sell two SOL for USDC. | swap SOL USDC 2 token
Exchange zero point one SOL for USDC | Exchange zero point one SOL for USDC. | swap SOL USDC 0.1 token
What is the price of SOL | What is the price of SOL? | price SOL
How much is SOL | How much is SOL? | price SOL
What's my balance | What's my balance? | portfolio
Show my portfolio | Show my portfolio. | portfolio
How much USDC do I have | How much USDC do I have? | portfolio
Cancel | Cancel. | cancel
Stop | Stop. | cancel
Cancel that | Cancel that. | cancel
Don't send it | Do not send it. | cancel
Send money to Mummy | Send money to mummy. | nothing | refused: needs_amount
Send five hundred to Mummy | Send five hundred to Mummy. | nothing | refused: ambiguous
Send five hundred rupees to Mummy and Papa | Send paanch sau rupaye to Mummy and Papa. | nothing | refused: ambiguous
Send five hundred rupees to Mummy tomorrow | Send paanch sau rupaye to Mummy tomorrow. | nothing | refused: unsupported_action
Should I sell my SOL | Should I sell my SOL? | nothing | refused: unsupported_action
Mummy ko paanch sau rupaye bhejo | Mummy ko paanch sau rupaye bhejo. | send Mummy USDC 500 inr
Papa ko do USDC bhej do | Papa ko do USDC bhej do. | send Papa USDC 2 token
Rahul ko dhai sau rupaye bhejna hai | Rahul ko dhai sau rupaye bhejna hai. | send Rahul USDC 250 inr
Das USDC ka SOL kharido | Das USDC ka COL khareedo. | swap USDC SOL 10 token | refused: unknown_token
Ek SOL bech do | Ek SOL bech do. | swap SOL USDC 1 token
SOL ka bhaav kya hai | S O L ka bhaav kya hai? | price SOL
Mera balance dikhao | Mera balance dikhao. | portfolio
Cancel kar do | Cancel kar do. | cancel
`;

/** On the English page: `transcribe`, `en-IN`. */
export const ON_THE_ENGLISH_PAGE = `
मुझे मम्मी को पांच सौ रुपये भेजने हैं | Mujhe mummy ko ₹500 bhejne hain. | send Mummy USDC 500 inr
अभी मम्मी को पांच सौ रुपये भेज दो | Abe mummy ko ₹500 bhej do. | send Mummy USDC 500 inr | refused: unknown_contact
ज़रा मम्मी को सौ रुपये भेज देना | Zara mummy ko ₹100 bhej dena. | send Mummy USDC 100 inr
मम्मी को पांच सौ रुपये भेजने हैं | Mummy ko ₹500 bhejne hain. | send Mummy USDC 500 inr
मम्मी को दो हज़ार रुपये भेजो | Mummy ko ₹2000 bhejo. | send Mummy USDC 2000 inr
पापा को ढाई सौ रुपये भेज दो | Papa ko ₹250 bhej do. | send Papa USDC 250 inr
राहुल को पचास रुपये दे दो | Rahul ko ₹50 de do. | send Rahul USDC 50 inr
सौ रुपये मम्मी को भेजना है | ₹100 mummy ko bhejna hai. | send Mummy USDC 100 inr
एक हज़ार रुपये का सोल खरीद लो | ₹1000 ka SOL khareed lo. | swap USDC SOL 1000 inr
पांच सौ रुपये का सोल ले लो | ₹500 ka SOL le lo. | swap USDC SOL 500 inr
प्रिया को दस रुपये भेजिए | Priya ko ₹10 bhejiye. | send Priya USDC 10 inr
मम्मी को पांच सौ रुपये ट्रांसफर करो | Mummy ko ₹500 transfer karo. | send Mummy USDC 500 inr
नेहा को डेढ़ सौ रुपये भेजो | Neha ko ₹150 bhejo. | send Neha USDC 150 inr
मम्मी को बीस हज़ार रुपये भेज दो | Mummy ko ₹20000 bhej do. | send Mummy USDC 20000 inr
करण को तीन सौ रुपये का यूएसडीसी भेजो | Karan ko ₹300 ka USDC bhejo. | send Karan USDC 300 inr
दीदी को सात सौ रुपये भेजना | Didi ko ₹700 bhejna. | send Didi USDC 700 inr
राहुल को दस डॉलर भेजो | Rahul ko 10 dollar bhejo. | send Rahul USDC 10 usd
मम्मी को बीस डॉलर भेजने हैं | Mummy ko $20 bhejne hain. | send Mummy USDC 20 usd
अभी पापा को पांच डॉलर भेज दो | Abhi Papa ko $5 bhej do. | send Papa USDC 5 usd
सौ डॉलर का सोल खरीदो | 100 dollar ka SOL khareedo. | swap USDC SOL 100 usd
मम्मी को पांच यूएसडीसी भेजो | Mummy ko 5 USDC bhejo. | send Mummy USDC 5 token
मम्मी को पांच यूएसडीटी भेजो | Mummy ko 5 USDT bhejo. | send Mummy USDT 5 token
पापा को ज़ीरो पॉइंट दो सोल भेजो | Papa ko 0.2 SOL bhejo. | send Papa SOL 0.2 token
दस यूएसडीसी का सोल ले लो | 10 USDC ka SOL le lo. | swap USDC SOL 10 token
अभी मम्मी को पांच सौ रुपये भेज दो | Abhi mummy ko ₹500 bhej do. | send Mummy USDC 500 inr
राहुल को दस डॉलर भेजो | Rahul ko $10 bhejo. | send Rahul USDC 10 usd
दस यूएसडीसी का सोल ले लो | 10 USD ke SOL le lo. | swap USDC SOL 10 token | swap USDC SOL 10 usd
अभी पापा को पांच डॉलर भेज दो | Abhi Papa ko 5 dollar bhej do. | send Papa USDC 5 usd
Send five hundred rupees to Mummy | Send five hundred rupees to mummy. | send Mummy USDC 500 inr
Please send five hundred rupees to Mummy | Please send five hundred rupees to Mummy. | send Mummy USDC 500 inr
Send Mummy five hundred rupees | Send Mummy five hundred rupees. | send Mummy USDC 500 inr
Pay Rahul ten dollars | Pay Rahul $10. | send Rahul USDC 10 usd
Send twenty rupees to Papa | Send ₹20 to Papa. | send Papa USDC 20 inr
Send half a USDC to Neha | Send half a USDC to Neha. | send Neha USDC 0.5 token
Transfer two USDC to Karan | Transfer to USDC to Karan. | send Karan USDC 2 token | refused: needs_amount
Give Priya one hundred rupees | Give Priya one hundred rupees. | send Priya USDC 100 inr
Send zero point zero one SOL to Mummy | Send 0.01 SOL to Mummy. | send Mummy SOL 0.01 token
Send one thousand five hundred rupees to Papa | Send one thousand five hundred rupees to Papa. | send Papa USDC 1500 inr
Send one lakh rupees to Mummy | Send 100000 rupees to mummy. | send Mummy USDC 100000 inr
Send two point five USDC to Rahul | Send 2.5 USDC to Rahul. | send Rahul USDC 2.5 token
Swap one USDC to SOL | Swap 1 USDC to SOL | swap USDC SOL 1 token
Swap ten dollars of SOL to USDC | Swap $10 of SOL to USDC. | swap SOL USDC 10 usd
Convert five USDC into SOL | Convert 5 USDC into SOL. | swap USDC SOL 5 token
Buy SOL with twenty USDC | Buy SOL with 20 USDC | swap USDC SOL 20 token
Sell one SOL | Cell 1 SOL. | swap SOL USDC 1 token | refused: not_understood
Sell two SOL for USDC | Sell to SOL for USDC. | swap SOL USDC 2 token | refused: needs_amount
Exchange zero point one SOL for USDC | Exchange 0.1 SOL for USDC | swap SOL USDC 0.1 token
What is the price of SOL | What is the price of SOL? | price SOL
How much is SOL | How much is SOL? | price SOL
What's my balance | What's my balance? | portfolio
Show my portfolio | Show my portfolio. | portfolio
How much USDC do I have | How much USDC do I have? | portfolio
Cancel | Cancel. | cancel
Stop | Stop. | cancel
Cancel that | Cancel that. | cancel
Don't send it | Do not send it. | cancel
Send money to Mummy | Send money to mummy. | nothing | refused: needs_amount
Send five hundred to Mummy | Send 500 to mummy. | nothing | refused: ambiguous
Send five hundred rupees to Mummy and Papa | Send five hundred rupees to Mummy and Papa. | nothing | refused: ambiguous
Send five hundred rupees to Mummy tomorrow | Send five hundred rupees to mummy tomorrow. | nothing | refused: unsupported_action
Should I sell my SOL | Should I sell my SOL? | nothing | refused: unsupported_action
Mummy ko paanch sau rupaye bhejo | Mummy ko ₹500 bhejo. | send Mummy USDC 500 inr
Papa ko do USDC bhej do | Papa ko 2 USDC bhej do. | send Papa USDC 2 token
Rahul ko dhai sau rupaye bhejna hai | Rahul ko ₹250 bhejna hai. | send Rahul USDC 250 inr
Das USDC ka SOL kharido | Daas USDC ka COL khareedo. | swap USDC SOL 10 token | refused: needs_amount
Ek SOL bech do | 1 SOL bech 2. | swap SOL USDC 1 token | refused: ambiguous
SOL ka bhaav kya hai | S O L ka bhaav kya hai? | price SOL
Mera balance dikhao | Mera balance dikhao. | portfolio
Cancel kar do | Cancel kar do. | cancel
Send five hundred rupees to Mummy | Send ₹500 to mummy. | send Mummy USDC 500 inr
Please send five hundred rupees to Mummy | Please send 500 rupees to mummy. | send Mummy USDC 500 inr
Send Mummy five hundred rupees | Send mummy ₹500. | send Mummy USDC 500 inr
Give Priya one hundred rupees | Give Priya 100 rupees. | send Priya USDC 100 inr
Send zero point zero one SOL to Mummy | Send 0.01 SOL to mummy. | send Mummy SOL 0.01 token
Swap one USDC to SOL | Swap 1 USDC to SOL. | swap USDC SOL 1 token
Buy SOL with twenty USDC | Buy SOL with 20 USDC. | swap USDC SOL 20 token
Sell two SOL for USDC | Sell 2 SOL for USDC. | swap SOL USDC 2 token
Exchange zero point one SOL for USDC | Exchange 0.1 SOL for USDC. | swap SOL USDC 0.1 token
Send five hundred rupees to Mummy and Papa | Send ₹500 to mummy and papa. | nothing | refused: ambiguous
Send five hundred rupees to Mummy tomorrow | Send ₹500 to mummy tomorrow. | nothing | refused: unsupported_action
Das USDC ka SOL kharido | 10, USDC ka SOL khareedo. | swap USDC SOL 10 token | refused: ambiguous
Ek SOL bech do | Ek Sol Beach Do. | swap SOL USDC 1 token | refused: unknown_contact
`;

/**
 * "राहुल को ... रुपये भेजो" for every number from 1 to 99 and some larger
 * ones, on the Hindi page: the number, and what was written.
 */
export const HINDI_NUMBERS = `
1 | Rahul ko ek rupaye bhejo.
2 | Rahul ko do rupaye bhejo.
3 | Rahul ko teen rupaye bhejo.
4 | Rahul ko chaar rupaye bhejo.
5 | Rahul ko paanch rupaye bhejo.
6 | Rahul ko chhah rupaye bhejo.
7 | Rahul ko saat rupaye bhejo.
8 | Rahul ko aath rupaye bhejo.
9 | Rahul ko nau rupaye bhejo.
10 | Rahul ko das rupaye bhejo.
11 | Rahul ko gyarah rupaye bhejo.
12 | Rahul ko baarah rupaye bhejo.
13 | Rahul ko terah rupaye bhejo.
14 | Rahul ko chaudah rupaye bhejo.
15 | Rahul ko pandrah rupaye bhejo.
16 | Rahul ko solah rupaye bhejo.
17 | Rahul ko satrah rupaye bhejo.
18 | Rahul ko atharah rupaye bhejo.
19 | Rahul ko unnees rupaye bhejo.
20 | Rahul ko bees rupaye bhejo.
21 | Rahul ko ikkis rupaye bhejo.
22 | Rahul ko baais rupaye bhejo.
23 | Rahul ko teis rupaye bhejo.
24 | Rahul ko chaubees rupaye bhejo.
25 | Rahul ko pachis rupaye bhejo.
26 | Rahul ko chhabbees rupaye bhejo.
27 | Rahul ko sattais rupaye bhejo.
28 | Rahul ko atthais rupaye bhejo.
29 | Lahaul ko untees rupaye bhejo. | refused: unknown_contact
30 | Rahul ko tees rupaye bhejo.
31 | Rahul ko ikattis rupaye bhejo.
32 | Rahul ko battis rupaye bhejo.
33 | Rahul ko taintis rupaye bhejo.
34 | Rahul ko chauntis rupaye bhejo.
35 | Rahul ko paintis rupaye bhejo.
36 | Rahul ko chhatees rupaye bhejo.
37 | Rahul ko saintis rupaye bhejo.
38 | Rahul ko adtees rupaye bhejo.
39 | Rahul ko unteelis rupaye bhejo. | refused: needs_amount
40 | Rahul ko chaalis rupaye bhejo.
41 | Rahul ko iktalis rupaye bhejo.
42 | Rahul ko bayalis rupaye bhejo.
43 | Rahul ko taintalis rupaye bhejo.
44 | Rahul ko chauntalis rupaye bhejo.
45 | Rahul ko paintalis rupaye bhejo.
46 | Rahul ko chhiyalis rupaye bhejo.
47 | Rahul ko saintalis rupaye bhejo.
48 | Rahul ko adtalis rupaye bhejo.
49 | Rahul ko unchaas rupaye bhejo.
50 | Rahul ko pachaas rupaye bhejo.
51 | Rahul ko ikyavan rupaye bhejo.
52 | Rahul ko baawan rupaye bhejo.
53 | Rahul ko tirepan rupaye bhejo.
54 | Rahul ko chauvan rupaye bhejo.
55 | Rahul ko pachpan rupaye bhejo.
56 | Rahul ko chhappan rupaye bhejo.
57 | Rahul ko sattavan rupaye bhejo.
58 | Rahul ko atthavan rupaye bhejo.
59 | Rahul ko unsath rupaye bhejo.
60 | Rahul ko saath rupaye bhejo.
61 | Rahul ko iksath rupaye bhejo.
62 | Rahul ko baasath rupaye bhejo.
63 | Rahul ko tirsath rupaye bhejo.
64 | Rahul ko chausath rupaye bhejo.
65 | Rahul ko painsath rupaye bhejo.
66 | Rahul ko chhiyasath rupaye bhejo.
68 | Rahul ko adsath rupaye bhejo.
67 | Rahul ko sadsath rupaye bhejo.
69 | Rahul ko unhattar rupaye bhejo.
70 | Rahul ko sattar rupaye bhejo.
71 | Rahul ko ikhattar rupaye bhejo.
72 | Rahul ko bahattar rupaye bhejo.
73 | Rahul ko tihattar rupaye bhejo.
74 | Rahul ko chauhattar rupaye bhejo.
75 | Rahul ko pachhattar rupaye bhejo.
76 | Rahul ko chhihattar rupaye bhejo.
77 | Rahul ko sathattar rupaye bhejo.
78 | Rahul ko athhattar rupaye bhejo.
79 | Rahul ko unasi rupaye bhejo.
80 | Rahul ko assi rupaye bhejo.
81 | Rahul ko ikyasi rupaye bhejo.
82 | Rahul ko bayasi rupaye bhejo.
83 | Rahul ko tirasi rupaye bhejo.
84 | Rahul ko chaurasi rupaye bhejo.
85 | Rahul ko pachasi rupaye bhejo.
86 | Rahul ko chhiyasi rupaye bhejo.
87 | Rahul ko satasi rupaye bhejo.
88 | Rahul ko athasi rupaye bhejo.
89 | Rahul ko nawasi rupaye bhejo.
90 | Rahul ko nabbe rupaye bhejo.
91 | Rahul ko ikyanve rupaye bhejo.
92 | Rahul ko baanve rupaye bhejo.
93 | Rahul ko tiranve rupaye bhejo.
94 | Rahul ko chauranve rupaye bhejo.
95 | Rahul ko pachanve rupaye bhejo.
96 | Rahul ko chhiyanve rupaye bhejo.
97 | Rahul ko sattanve rupaye bhejo.
98 | Rahul ko atthaanve rupaye bhejo.
99 | Rahul ko ninyanve rupaye bhejo.
125 | Rahul ko sawa sau rupaye bhejo.
150 | Rahul ko dedh sau rupaye bhejo.
175 | Rahul ko paune do sau rupaye bhejo.
250 | Rahul ko dhai sau rupaye bhejo.
350 | Rahul ko saadhe teen sau rupaye bhejo.
101 | Rahul ko ek sau ek rupaye bhejo.
551 | Rahul ko paanch sau ikyavan rupaye bhejo.
999 | Rahul ko nau sau ninyanve rupaye bhejo.
1000 | Rahul ko ek hazaar rupaye bhejo.
1100 | Rahul ko gyarah sau rupaye bhejo.
1500 | Rahul ko dedh hazaar rupaye bhejo.
2500 | Rahul ko dhai hazar rupaye bhejo.
4500 | Rahul ko saade chaar hazaar rupaye bhejo.
10000 | Rahul ko das hazaar rupaye bhejo.
1250 | Rahul ko saadhe barah sau rupaye bhejo.
`;
