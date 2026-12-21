import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe,expect,it,vi} from "vitest";
const navigationState=vi.hoisted(()=>({pathname:"/"}));
vi.mock("next/navigation",()=>({usePathname:()=>navigationState.pathname}));
vi.mock("next/link",()=>({default:({href,children,prefetch:_prefetch,...props}:any)=><a href={href} {...props}>{children}</a>}));
vi.mock("next/image",()=>({default:({priority:_priority,unoptimized:_unoptimized,...props}:any)=>React.createElement("img",props)}));
import {SceneNavigation} from "./scene-navigation";
import { surfaceContract } from "@/navigation/surface-contract";
import {SceneNavigationPanels} from "./scene-navigation-panels";
import {UserNavControl} from "./auth/user-nav-control";
const paths=["/hexagrams","/methods/yarrow-stalks","/methods/mei-hua-yi-shu","/methods/manual-cast","/guides/how-to-ask-the-i-ching","/guides/changing-lines","/guides/primary-relating-hexagrams","/help","/privacy","/terms","/acceptable-use"];
describe("approved scene navigation integration",()=>{
 it.each(["en","zh-Hans"] as const)("preserves all existing destinations for %s",locale=>{
  const core=renderToStaticMarkup(<SceneNavigation locale={locale}/>);
  const methods=renderToStaticMarkup(<SceneNavigationPanels locale={locale} panel="methods" id="fixture" onClose={()=>{}}/>);
  const info=renderToStaticMarkup(<SceneNavigationPanels locale={locale} panel="info" id="fixture" onClose={()=>{}}/>);
  const html=core+methods+info;
  for(const path of paths)expect(html).toContain(`href="${locale==="en"?"":"/zh"}${path}"`);
  const aboutPath=locale==="en"?"/about":"/zh/about";
  expect(info).toContain(`href="${aboutPath}"`);
  expect(core).toContain(`href="${aboutPath}"`);
  expect(html).toContain('href="mailto:support@quickiching.com"');
  expect(html).not.toMatch(/href="(?:\/zh)?\/methods"/);
  expect(core).toContain('aria-expanded="false"');
  expect(core).toContain("data-scene-route-graph");
  for(const path of paths.filter(path=>path!=="/hexagrams"))expect(core).toContain(`href="${locale==="en"?"":"/zh"}${path}"`);
  expect(core).toContain('href="mailto:support@quickiching.com"');
  expect(core).not.toContain("scene-methods-panel");
  expect(core).not.toContain("scene-info-panel");
  expect(core).not.toContain("/navigation/method-yarrow.webp");
 });
 it("switches to the locale-equivalent route outside the homepage",()=>{
  navigationState.pathname="/hexagrams";
  const english=renderToStaticMarkup(<SceneNavigation locale="en"/>);
  expect(english).toContain('href="/zh/hexagrams"');
  navigationState.pathname="/zh/hexagrams";
  const chinese=renderToStaticMarkup(<SceneNavigation locale="zh-Hans"/>);
  expect(chinese).toContain('href="/hexagrams"');
  navigationState.pathname="/";
 });
 it("keeps the approved live HTML labels and privacy entry",()=>{
  const core=renderToStaticMarkup(<SceneNavigation/>);
  const methods=renderToStaticMarkup(<SceneNavigationPanels locale="en" panel="methods" id="fixture" onClose={()=>{}}/>);
  const info=renderToStaticMarkup(<SceneNavigationPanels locale="en" panel="info" id="fixture" onClose={()=>{}}/>);
  const html=core+methods+info;
  for(const label of ["Hexagrams","Other Methods","Info","Yarrow Stalks","Mei Hua Yi Shu","Manual Cast","Privacy Settings","EN","中文"])expect(html).toContain(label);
 });
 it("renders one fixed partner viewport with ten independently clickable rotating badges only on S01",()=>{
  const home=renderToStaticMarkup(<SceneNavigation locale="en" contract={surfaceContract("S01")}/>);
  expect(home).toContain('<div class="scene-partnership"><span class="scene-partnership-label">In partnership with</span><div class="scene-partner-viewport" aria-label="Partner links">');
  expect(home).not.toContain("scene-partner-list");
  expect(home.match(/class="scene-partner-link"/g)).toHaveLength(10);
  expect(home).toContain('data-partner-id="startup-fame" data-partner-state="active"');
  expect(home).toContain('data-partner-id="better-launch" data-partner-state="next"');
  expect(home).toContain('data-partner-id="shipstry" data-partner-state="hidden"');
  expect(home).toContain('data-partner-id="launchkiwi" data-partner-state="hidden"');
  expect(home).toContain('data-partner-id="saas-cubes" data-partner-state="hidden"');
  expect(home).toContain('data-partner-id="launchbuck" data-partner-state="hidden"');
  expect(home).toContain('data-partner-id="sumodir" data-partner-state="hidden"');
  expect(home).toContain('data-partner-id="tooldirs" data-partner-state="hidden"');
  expect(home).toContain('data-partner-id="hicyou" data-partner-state="hidden"');
  expect(home).toContain('data-partner-id="smol-launch" data-partner-state="hidden"');
  expect(home).toContain('href="https://startupfa.me/s/quick-i-ching?utm_source=www.quickiching.com"');
  expect(home).toContain('src="/partner-badges/startup-fame-featured-dark.webp"');
  expect(home).not.toContain("badge?t=small");
  expect(home).toContain('href="https://www.betterlaunch.co/product/quick-i-ching"');
  expect(home).toContain('src="https://www.betterlaunch.co/badge-launching-gradient.svg"');
  expect(home).toContain('href="https://shipstry.com/"');
  expect(home).toContain('src="https://shipstry.com/badges/featured.svg"');
  expect(home).toContain('href="https://launchkiwi.com/p/quick-i-ching"');
  expect(home).toContain('src="https://launchkiwi.com/badge-light.svg" alt="" width="198" height="62"');
  expect(home).toContain('href="https://saascubes.com/"');
  expect(home).toContain('src="https://saascubes.com/images/badges/badge-light.png" alt="" width="175" height="54"');
  expect(home).toContain('href="https://launchbuck.com/p/quick-i-ching"');
  expect(home).toContain('src="https://launchbuck.com/badges/card-light.png" alt="" width="190" height="58"');
  expect(home).toContain('href="https://sumodir.com"');
  expect(home).not.toContain('src="https://sumodir.com/badge.png"');
  expect(home).toContain('aria-label="Featured on SumoDir"');
  expect(home).toContain('href="https://tooldirs.com"');
  expect(home).not.toContain('src="https://tooldirs.com/badge/badge_light.svg"');
  expect(home).toContain('aria-label="Featured on ToolDirs"');
  expect(home).toContain('href="https://hicyou.com"');
  const hiCyouBadge = /<a\b[^>]*\bdata-partner-id="hicyou"[^>]*>([\s\S]*?)<\/a>/;
  for (const html of [home, renderToStaticMarkup(<SceneNavigation locale="zh-Hans" contract={surfaceContract("S01")}/>)]) {
   const badge = html.match(hiCyouBadge)?.[0];
   expect(badge).toContain('href="https://hicyou.com"');
   expect(badge).toContain('src="https://hicyou.com/badge/featured-light.svg" alt="" width="184" height="54"');
   expect(badge).toContain('loading="lazy"');
   expect(badge).toContain('aria-hidden="true" tabindex="-1"');
  }
  expect(home).toContain('aria-label="Featured on HiCyou"');
  expect(home.match(/href="https:\/\/smollaunch\.com"/g)).toHaveLength(1);
  const smolBadge = /<a\b[^>]*\bdata-partner-id="smol-launch"[^>]*>([\s\S]*?)<\/a>/;
  for (const html of [home, renderToStaticMarkup(<SceneNavigation locale="zh-Hans" contract={surfaceContract("S01")}/>)]) {
   const badge = html.match(smolBadge)?.[0];
   expect(badge).toContain('href="https://smollaunch.com"');
   expect(badge).toContain('src="https://smollaunch.com/badges/featured.svg" alt="Quick I Ching — Featured on Smol Launch" width="250" height="60"');
   expect(badge).toContain('loading="lazy"');
   expect(badge).toContain('aria-hidden="true" tabindex="-1"');
  }
  expect(home).toContain('aria-label="Quick I Ching — Featured on Smol Launch"');
  expect(home.match(/target="_blank"/g)).toHaveLength(10);
  expect(home.match(/rel="noopener noreferrer"/g)).toHaveLength(10);
  expect(home).toContain('src="/partner-badges/startup-fame-featured-dark.webp" alt="" width="171" height="54"');
  expect(home).not.toContain('alt="Quick I Ching - Featured on Startup Fame"');
  expect(home.match(/tabindex="-1"/g)).toHaveLength(9);

  const chineseHome=renderToStaticMarkup(<SceneNavigation locale="zh-Hans" contract={surfaceContract("S01")}/>);
  expect(chineseHome).toContain('<span class="scene-partnership-label">合作伙伴</span>');
  expect(chineseHome).toContain('aria-label="合作伙伴链接"');
  expect(chineseHome).toContain('aria-label="打开第一个合作伙伴网站"');
  expect(chineseHome).toContain('aria-label="打开第二个合作伙伴网站"');
  expect(chineseHome).toContain('aria-label="打开第三个合作伙伴网站"');
  expect(chineseHome).toContain('aria-label="打开第四个合作伙伴网站"');
  expect(chineseHome).toContain('aria-label="打开第五个合作伙伴网站"');
  expect(chineseHome).toContain('aria-label="打开第六个合作伙伴网站"');
  expect(chineseHome).toContain('aria-label="打开合作伙伴 SumoDir 网站"');
  expect(chineseHome).toContain('aria-label="打开合作伙伴 ToolDirs 网站"');
  expect(chineseHome).toContain('aria-label="打开合作伙伴 HiCyou 网站"');
  expect(chineseHome).toContain('aria-label="打开合作伙伴 Smol Launch 网站"');
  expect(chineseHome).not.toContain("In partnership with");

  const refining=renderToStaticMarkup(<SceneNavigation locale="en" contract={surfaceContract("S02")}/>);
  expect(refining).not.toContain("scene-partnership");
  expect(refining).not.toContain("startupfa.me");
  expect(refining).not.toContain("betterlaunch.co");
  expect(refining).not.toContain("shipstry.com");
  expect(refining).not.toContain("launchkiwi.com");
  expect(refining).not.toContain("saascubes.com");
  expect(refining).not.toContain("launchbuck.com");
  expect(refining).not.toContain("sumodir.com");
  expect(refining).not.toContain("tooldirs.com");
  expect(refining).not.toContain("hicyou.com");
  expect(refining).not.toContain("smollaunch.com");
 });

 it("reuses the sign-in callback without introducing a second signup flow",()=>{
  const html=renderToStaticMarkup(<UserNavControl appearance="scene" initialUser={null}/>);
  expect(html).toContain('href="/signin?callbackURL=%2F"');expect(html).toContain("Sign In");expect(html).not.toContain('/signup');
 });
 it("retains the existing authenticated readings, account and settings menu",()=>{
  const html=renderToStaticMarkup(<UserNavControl appearance="scene" initialUser={{id:"fixture",email:"reader@example.com"}} initialOpen/>);
  expect(html).toContain('>Account<');expect(html).toContain('href="/my-readings"');expect(html).toContain("My Account");expect(html).toContain("Settings");
 });
 it("obeys accountControl even when auth capability is enabled",()=>{
  for (const surfaceId of ["S17","S18"] as const) {
   const html=renderToStaticMarkup(<SceneNavigation locale="en" authEnabled contract={surfaceContract(surfaceId)}/>);
   expect(html).not.toContain("data-shell-account");
  }
  const allowed=renderToStaticMarkup(<SceneNavigation locale="en" authEnabled contract={surfaceContract("S06")}/>);
  expect(allowed).toContain("data-shell-account");
 });
});
