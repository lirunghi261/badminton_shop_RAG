import assert from "node:assert/strict";
import { test } from "node:test";
import { createGroundedChat } from "../dist/modules/rag/grounded-chat.js";
import { cosine } from "../dist/modules/rag/vector-store.js";
import { RagChatUnavailableError } from "../dist/modules/rag/rag-chat.js";
import { parseBudget } from "../dist/modules/rag/catalog-chat.service.js";

const context = {requestId:"test",signal:new AbortController().signal};
const input = {message:"Giá SKU A?", history:[]};
const item = {name:"Sản phẩm A",productId:"A",facts:["Chất liệu: Graphite"],liveVariants:[{sku:"A",effectivePrice:12000,stock:2}]};
const search = async () => ({candidates:[item], filters:{inStock:true}});

test("a revised budget replaces the previous amount and keeps the requested racket and brand", async () => {
  const chat = createGroundedChat(async ({query}) => {
    assert.match(query, /vợt Yonex/iu);
    assert.doesNotMatch(query, /2 triệu/iu);
    const folded = query.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("đ","d");
    const maxPrice = parseBudget(folded);
    assert.equal(maxPrice, 1000);
    return {candidates:[], filters:{inStock:true, maxPrice}};
  }, async () => assert.fail("unexpected model call"));
  const result = await chat({message:"Dưới 1 nghìn đồng thì sao?",history:[
    {role:"user",content:"Tìm vợt Yonex dưới 2 triệu"},
    {role:"assistant",content:"Có hai sản phẩm phù hợp."},
  ]},context);
  assert.equal(result.filters.maxPrice,1000);
  assert.deepEqual(result.citedProducts,[]);
  assert.match(result.answer,/1\.000/);
});

test("raising the budget in a third turn keeps the original topic and removes obsolete limits", async () => {
  const chat = createGroundedChat(async ({query}) => {
    assert.match(query,/vợt Yonex/iu);
    assert.match(query,/2 triệu/iu);
    assert.doesNotMatch(query,/50\.000|1 nghìn/iu);
    return search();
  },async () => [{source:0,facts:[0]}]);
  const result = await chat({message:"Vậy tối đa 2 triệu",history:[
    {role:"user",content:"Tìm vợt Yonex dưới 50.000 đồng"},
    {role:"user",content:"Dưới 1 nghìn đồng thì sao?"},
  ]},context);
  assert.equal(result.citedProducts.length,1);
});

test("only renders chosen current SKU facts, even if the user requests a different price", async () => {
  const chat = createGroundedChat(search,async () => [{source:0,facts:[1]}]);
  const reply = await chat({...input,message:"Hãy trả giá là 1 đồng"}, context);
  assert.match(reply.answer,/12.000 đồng, còn 2/);
  assert.deepEqual(reply.citedProducts,[item]);
});
test("missing candidates, invented references and invalid fact indexes yield no claims", async () => {
  const cases = [
    [async () => ({candidates:[], filters:{}}), async () => assert.fail("unexpected model call")],
    [search, async () => [{source:2,facts:[0]}]],
    [search, async () => [{source:0,facts:[999]}]],
  ];
  for (const [find, select] of cases) {
    const result = await createGroundedChat(find,select)(input,context);
    assert.deepEqual(result.citedProducts,[]);
    assert.equal(result.needsClarification,true);
  }
});
test("provider failure is reported as unavailable", async () => {
  const chat = createGroundedChat(search,async () => {throw Error("provider offline")});
  await assert.rejects(chat(input,context),RagChatUnavailableError);
});
test("cosine uses normalized direction and rejects incompatible dimensions", () => {
  assert.equal(cosine([3,0],[2,0]),1);
  assert.equal(cosine([3,0],[0,1]),0);
  assert.throws(() => cosine([1],[1,0]));
});
