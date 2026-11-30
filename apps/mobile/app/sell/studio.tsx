import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { displayStyles, getProductType, productTypes, storefrontLayouts, type CatalogueResponse, type DisplayStyle, type Listing, type ProductType, type StorefrontLayout } from '@katondo/contracts';
import ListingTile from '../../components/ListingTile';
import MediaPicker, { type UploadedMedia } from '../../components/MediaPicker';
import Screen from '../../components/Screen';
import { TypeArt, fetchJson, formatPrice, useTheme } from '../../components/kit';
import { Button, Card, Choice, Field, H1, H2, Loading, Notice, P, Row, go } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { minorFromText } from '../../lib/orders';

const steps = ['What you’re selling', 'Details', 'How it looks', 'Review'] as const;
const categoryForType: Partial<Record<ProductType, string>> = {
  fashion: 'fashion', electronics: 'electronics', vehicles: 'vehicles', property: 'property',
  home: 'home-living', food: 'food-groceries', agriculture: 'farm-agriculture', handmade: 'art-handmade', services: 'services',
};
type SellerState = 'checking' | 'signed-out' | 'none' | 'pending' | 'in_review' | 'verified' | 'rejected' | 'suspended' | 'unavailable';
const notices: Partial<Record<SellerState, { text: string; action?: [string, string] }>> = {
  'signed-out': { text: 'You can try the studio and preview a listing. To save or publish, sign in and apply to sell.', action: ['Apply to sell', '/sell'] },
  none: { text: 'You can try the studio and preview a listing, but you need an approved seller account to save or publish it.', action: ['Apply to sell', '/sell'] },
  pending: { text: 'We’re checking your seller application. You can save drafts now; you can publish once you’re approved.' },
  in_review: { text: 'We’re checking your seller application. You can save drafts now; you can publish once you’re approved.' },
  rejected: { text: 'Your seller application wasn’t approved, so you can’t save or publish listings. We emailed you the reason.', action: ['Ask for a second look', '/help/new?category=seller_decision'] },
  suspended: { text: 'Your shop is suspended, so you can’t save or publish listings.', action: ['Get help', '/help/new?category=seller_decision'] },
  unavailable: { text: 'We couldn’t check your seller account just now. You can keep working and try saving later.' },
};

function Chips({ options, value, onChange }: { options: Array<[string, string]>; value: string; onChange: (value: string) => void }) {
  const { theme } = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 6 }}>
      {options.map(([key, label]) => (
        <Pressable key={key} accessibilityRole="radio" accessibilityState={{ selected: value === key }} onPress={() => onChange(key)}
          style={{ paddingHorizontal: 14, minHeight: 40, justifyContent: 'center', borderRadius: 999, borderWidth: 1, borderColor: value === key ? theme.brand : theme.line, backgroundColor: value === key ? theme.brandPale : theme.surface }}>
          <Text style={{ color: value === key ? theme.brand : theme.ink, fontWeight: '600', fontSize: 14 }}>{label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

export default function StudioScreen() {
  const { theme } = useTheme();
  const { signedIn, ready, api } = useAuth();
  const [catalogue, setCatalogue] = useState<CatalogueResponse | null>(null);
  const [step, setStep] = useState(0);
  const [productType, setProductType] = useState<ProductType | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [condition, setCondition] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [attributes, setAttributes] = useState<Record<string, string>>({});
  const [displayStyle, setDisplayStyle] = useState<DisplayStyle>('classic');
  const [shopLayout, setShopLayout] = useState<StorefrontLayout>('grid');
  const [media, setMedia] = useState<UploadedMedia[]>([]);
  const [sellerState, setSellerState] = useState<SellerState>('checking');
  const [message, setMessage] = useState<{ tone: 'info' | 'error' | 'success'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { void fetchJson<CatalogueResponse>('/api/catalogue').then(setCatalogue); }, []);
  useEffect(() => {
    if (!ready) return;
    if (!signedIn) { setSellerState('signed-out'); return; }
    api<{ application: { verification_status?: SellerState } | null }>('/api/seller/onboarding')
      .then(async (payload) => {
        if (payload.application?.verification_status) { setSellerState(payload.application.verification_status); return; }
        // Shops set up before applications existed have no application row.
        const shop = await api<{ seller: { verificationStatus: SellerState } | null }>('/api/seller/listings').catch(() => ({ seller: null }));
        setSellerState(shop.seller?.verificationStatus ?? 'none');
      }).catch(() => setSellerState('unavailable'));
  }, [ready, signedIn, api]);

  const categories = catalogue?.categories ?? [];
  const market = catalogue?.market;
  const type = productType ? getProductType(productType) : null;
  const readyMedia = media.filter((item) => item.state === 'ready' && item.id);
  const mediaBusy = media.some((item) => item.state === 'uploading');
  const canSave = ['pending', 'in_review', 'verified', 'unavailable'].includes(sellerState);
  const canPublish = sellerState === 'verified' || sellerState === 'unavailable';
  const notice = notices[sellerState];
  const priceMinor = minorFromText(price);
  const detailsComplete = title.trim().length >= 3 && description.trim().length >= 10 && priceMinor > 0 && Boolean(condition);

  function chooseType(id: ProductType) {
    const next = getProductType(id);
    setProductType(id); setDisplayStyle(next.suggestedStyles[0]); setCondition(next.conditions[0]); setAttributes({});
    setCategoryId(categories.find((category) => category.slug === categoryForType[id])?.id ?? categories[0]?.id ?? '');
    setStep(1);
  }

  const preview: Listing = useMemo(() => ({
    id: 'preview', title: title.trim() || (type ? `Your ${type.label.split(' ')[0].toLowerCase()} listing` : 'Your listing'), description, priceMinor,
    currency: market?.currency ?? 'ZMW', condition: condition || 'new', categoryId,
    categoryName: categories.find((category) => category.id === categoryId)?.name ?? type?.label ?? '', sellerId: null, sellerName: 'Your shop',
    quantity: Number(quantity) || 1, productType: productType ?? 'general', displayStyle, attributes,
    media: readyMedia.map((item) => ({ type: item.type, url: item.url ?? '', thumbnailUrl: item.thumbnailUrl })), createdAt: new Date().toISOString(),
  }), [title, description, priceMinor, market, condition, categoryId, categories, type, quantity, productType, displayStyle, attributes, readyMedia]);

  async function save(publish: boolean) {
    setSaving(true); setMessage(null);
    try {
      await api('/api/seller/listings', { method: 'POST', body: { title, description, priceMinor, quantity: Number(quantity), condition, categoryId, productType, displayStyle, attributes, publish, mediaIds: readyMedia.map((item) => item.id) } });
      await api('/api/seller/storefront', { method: 'PATCH', body: { layout: shopLayout } }).catch(() => undefined);
      setMessage({ tone: 'success', text: publish ? 'Published. Your listing is live. Manage it under Your listings.' : 'Saved as a draft. Find it under Your listings.' });
    } catch (failure) { setMessage({ tone: 'error', text: (failure as Error).message }); } finally { setSaving(false); }
  }

  if (!catalogue) return <Screen><H1>Listing studio</H1><Loading /></Screen>;

  return (
    <Screen>
      <H1>Listing studio</H1>
      {notice && sellerState !== 'checking' && (
        <Notice><P small>{notice.text}</P>{notice.action && <Button label={notice.action[0]} kind="text" onPress={() => go(notice.action![1])} style={{ alignSelf: 'flex-start' }} />}</Notice>
      )}
      <Row style={{ marginTop: 14, flexWrap: 'wrap', gap: 6 }}>
        {steps.map((label, index) => {
          const locked = (index > 0 && !productType) || (index > 1 && !detailsComplete);
          return (
            <Pressable key={label} accessibilityRole="tab" accessibilityState={{ selected: index === step, disabled: locked }} disabled={locked} onPress={() => setStep(index)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: index === step ? theme.ink : 'transparent', opacity: locked ? 0.4 : 1 }}>
              <Text style={{ color: index === step ? theme.paper : index < step ? theme.brand : theme.muted, fontWeight: '800', fontSize: 13 }}>{index < step ? '✓' : index + 1}</Text>
              <Text style={{ color: index === step ? theme.paper : theme.muted, fontWeight: '600', fontSize: 13 }}>{label}</Text>
            </Pressable>
          );
        })}
      </Row>

      {step === 0 && (
        <View>
          <H2>What are you selling?</H2>
          <P muted small>This decides which details we ask for and the display styles we suggest.</P>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12, marginTop: 12 }}>
            {productTypes.map((item) => (
              <Pressable key={item.id} accessibilityRole="button" accessibilityState={{ selected: productType === item.id }} onPress={() => chooseType(item.id)}
                style={{ width: '48%', padding: 10, borderRadius: 18, borderWidth: productType === item.id ? 2 : 1, borderColor: productType === item.id ? theme.brand : theme.line, backgroundColor: theme.surface }}>
                <TypeArt type={item.id} height={60} radius={12} />
                <Text style={{ color: theme.ink, fontWeight: '700', fontSize: 15, marginTop: 8 }}>{item.label}</Text>
                <Text style={{ color: theme.muted, fontSize: 12, marginTop: 2 }} numberOfLines={2}>{item.description}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}

      {step === 1 && type && (
        <View>
          <H2>Tell buyers about it</H2>
          <Field label="Title" maxLength={120} value={title} onChangeText={setTitle} placeholder={type.id === 'vehicles' ? 'Toyota Hilux 2.8 double cab' : 'What is it?'} />
          <Field label="Description" multiline maxLength={5000} value={description} onChangeText={setDescription} placeholder="Condition, what’s included, how to collect…" />
          <Row style={{ alignItems: 'flex-start' }}>
            <Field label={`Price (${market?.currency ?? 'ZMW'})`} keyboardType="decimal-pad" value={price} onChangeText={setPrice} placeholder="0.00" style={{ flex: 1 }} />
            <Field label="Quantity" keyboardType="number-pad" value={quantity} onChangeText={(value) => setQuantity(value.replace(/\D/g, ''))} style={{ width: 110 }} />
          </Row>
          <Text style={{ color: theme.ink, fontSize: 14, fontWeight: '600', marginTop: 16 }}>Condition</Text>
          <Chips value={condition} onChange={setCondition} options={type.conditions.map((item) => [item, item[0].toUpperCase() + item.slice(1)])} />
          <Text style={{ color: theme.ink, fontSize: 14, fontWeight: '600', marginTop: 12 }}>Category</Text>
          <Chips value={categoryId} onChange={setCategoryId} options={categories.map((category) => [category.id, category.name])} />
          {type.fields.length > 0 && <H2>{type.label} details</H2>}
          {type.fields.map((field) => field.options ? (
            <View key={field.key} style={{ marginTop: 10 }}>
              <Text style={{ color: theme.ink, fontSize: 14, fontWeight: '600' }}>{field.label}</Text>
              <Chips value={attributes[field.key] ?? ''} onChange={(value) => setAttributes({ ...attributes, [field.key]: value })} options={field.options.map((option) => [option, option])} />
            </View>
          ) : (
            <Field key={field.key} label={field.label} maxLength={120} placeholder={field.placeholder} value={attributes[field.key] ?? ''} onChangeText={(value) => setAttributes({ ...attributes, [field.key]: value })} />
          ))}
          <MediaPicker items={media} onChange={setMedia} disabledReason={canSave ? null : 'Photos and videos can be added once you’ve applied to sell.'} />
          {!detailsComplete && <P muted small style={{ marginTop: 14 }}>Add a title, a description of at least 10 characters and a price to continue.</P>}
          <Row style={{ marginTop: 18 }}>
            <Button label="Back" kind="quiet" onPress={() => setStep(0)} />
            <Button label="Choose how it looks" disabled={!detailsComplete} onPress={() => setStep(2)} style={{ flex: 1 }} />
          </Row>
        </View>
      )}

      {step === 2 && type && (
        <View>
          <H2>How should buyers see it?</H2>
          <P muted small>Your choice changes the card in feeds and the layout of the listing page. You can change it later.</P>
          {displayStyles.map((style) => <Choice key={style.id} selected={displayStyle === style.id} title={`${style.label}${type.suggestedStyles.includes(style.id) ? '  · Suggested' : ''}`} detail={style.description} onPress={() => setDisplayStyle(style.id)} />)}
          <H2>Preview</H2>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}><ListingTile listing={preview} locale={market?.locale ?? 'en-ZM'} theme={theme} /></View>
          <H2>Your shop page</H2>
          {storefrontLayouts.map((layout) => <Choice key={layout.id} selected={shopLayout === layout.id} title={layout.label} detail={layout.description} onPress={() => setShopLayout(layout.id)} />)}
          <Row style={{ marginTop: 18 }}>
            <Button label="Back" kind="quiet" onPress={() => setStep(1)} />
            <Button label="Review listing" onPress={() => setStep(3)} style={{ flex: 1 }} />
          </Row>
        </View>
      )}

      {step === 3 && type && (
        <View>
          <H2>Ready to go?</H2>
          <Card>
            {[['Type', type.label], ['Display', displayStyles.find((style) => style.id === displayStyle)?.label ?? ''], ['Shop layout', storefrontLayouts.find((layout) => layout.id === shopLayout)?.label ?? ''], ['Price', formatPrice(priceMinor, market?.currency ?? 'ZMW', market?.locale ?? 'en-ZM')], ['Photos', String(readyMedia.length)]].map(([label, value]) => (
              <Row key={label} style={{ justifyContent: 'space-between', paddingVertical: 5 }}><P muted>{label}</P><P style={{ fontWeight: '600' }}>{value}</P></Row>
            ))}
          </Card>
          <View style={{ marginTop: 14, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}><ListingTile listing={preview} locale={market?.locale ?? 'en-ZM'} theme={theme} /></View>
          {canSave && !canPublish && <P muted small style={{ marginTop: 12 }}>You can save this as a draft now and publish it once your seller account is approved.</P>}
          {message && <Notice tone={message.tone}>{message.text}</Notice>}
          {message?.tone === 'success' && (
            <Row style={{ marginTop: 12 }}>
              <Button label="Your listings" kind="quiet" onPress={() => go('/sell/listings')} style={{ flex: 1 }} />
              <Button label="List another" onPress={() => { setStep(0); setProductType(null); setTitle(''); setDescription(''); setPrice(''); setQuantity('1'); setAttributes({}); setMedia([]); setMessage(null); }} style={{ flex: 1 }} />
            </Row>
          )}
          {message?.tone !== 'success' && canPublish && <Button label={saving ? 'Publishing…' : mediaBusy ? 'Waiting for uploads…' : 'Publish'} busy={saving} disabled={mediaBusy} onPress={() => void save(true)} style={{ marginTop: 16 }} />}
          {message?.tone !== 'success' && canSave && <Button label="Save draft" kind="quiet" disabled={saving || mediaBusy} onPress={() => void save(false)} style={{ marginTop: 10 }} />}
          {!canSave && notice?.action && <Button label={notice.action[0]} onPress={() => go(notice.action![1])} style={{ marginTop: 16 }} />}
          <Button label="Back" kind="text" onPress={() => setStep(2)} style={{ alignSelf: 'center', marginTop: 6 }} />
        </View>
      )}
    </Screen>
  );
}
