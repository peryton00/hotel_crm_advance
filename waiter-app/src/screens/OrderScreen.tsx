import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  createDineInOrder,
  listActiveOrders,
  listMenuCategories,
  listMenuItems,
  listTables,
  MenuCategory,
  MenuItem,
  Order,
  RestaurantTable,
  StaffUser,
  subscribeToEvents,
} from '../api';
import { ThemeColors, useTheme } from '../theme';
import {
  filterOrderableTables,
  formatOrderStatusLabel,
  formatPaise,
  generateIdempotencyKey,
  isActiveUnpaidOrder,
} from '../utils';

interface OrderScreenProps {
  user: StaffUser;
  preselectedTableId?: string | null;
}

export function OrderScreen({ user, preselectedTableId }: OrderScreenProps) {
  const { colors, shared } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [activeOrders, setActiveOrders] = useState<Order[]>([]);
  const [showActiveDishes, setShowActiveDishes] = useState(true);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(
    preselectedTableId ?? null
  );
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [orderNote, setOrderNote] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateIdempotencyKey());
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const lastPreselectRef = useRef<string | null | undefined>(preselectedTableId);

  const orderableTables = useMemo(
    () => filterOrderableTables(tables, user.id),
    [tables, user.id]
  );

  // Only apply preselectedTableId when it explicitly changes (never snap back on manual chip tap)
  useEffect(() => {
    if (preselectedTableId !== lastPreselectRef.current) {
      if (orderableTables.length === 0) return;
      lastPreselectRef.current = preselectedTableId;
      if (preselectedTableId && orderableTables.some((t) => t.id === preselectedTableId)) {
        setSelectedTableId(preselectedTableId);
      }
    }
  }, [preselectedTableId, orderableTables]);

  // Keep selectedTableId valid once orderableTables are loaded
  useEffect(() => {
    if (loading || orderableTables.length === 0) return;
    setSelectedTableId((prev) => {
      if (prev && orderableTables.some((t) => t.id === prev)) return prev;
      if (preselectedTableId && orderableTables.some((t) => t.id === preselectedTableId)) {
        return preselectedTableId;
      }
      return orderableTables[0]?.id ?? null;
    });
  }, [loading, orderableTables, preselectedTableId]);

  const loadData = useCallback(async () => {
    try {
      const [tbls, ords, cats, menu] = await Promise.all([
        listTables(),
        listActiveOrders().catch(() => [] as Order[]),
        listMenuCategories().catch(() => [] as MenuCategory[]),
        listMenuItems(),
      ]);
      setTables(tbls);
      setActiveOrders(ords.filter(isActiveUnpaidOrder));
      setCategories(cats.filter((c) => c.is_active));
      setItems(menu.filter((m) => m.is_available));
      const allowed = filterOrderableTables(tbls, user.id);
      setSelectedTableId((prev) =>
        prev && allowed.some((t) => t.id === prev) ? prev : allowed[0]?.id ?? null
      );
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to load menu',
      });
    } finally {
      setLoading(false);
    }
  }, [user.id]);

  const refreshTablesAndOrders = useCallback(async () => {
    try {
      const [tbls, ords] = await Promise.all([
        listTables(),
        listActiveOrders().catch(() => [] as Order[]),
      ]);
      setTables(tbls);
      setActiveOrders(ords.filter(isActiveUnpaidOrder));
    } catch {
      // Ignore transient background refresh errors
    }
  }, []);

  useEffect(() => {
    void loadData();
    const unsub = subscribeToEvents((evt) => {
      if (
        evt.event === 'NEW_ORDER' ||
        evt.event === 'ORDER_CREATED' ||
        evt.event === 'ORDER_UPDATED' ||
        evt.event === 'ORDER_STATUS_CHANGED' ||
        evt.event === 'TABLE_STATUS_CHANGED' ||
        evt.event === 'TABLE_WAITER_ASSIGNED'
      ) {
        void refreshTablesAndOrders();
      }
    });
    return unsub;
  }, [loadData, refreshTablesAndOrders]);

  const selectedTable = useMemo(
    () => orderableTables.find((t) => t.id === selectedTableId) ?? null,
    [orderableTables, selectedTableId]
  );

  const selectedTableDishes = useMemo(() => {
    if (!selectedTableId) return [];
    const rows: Array<{
      key: string;
      name: string;
      quantity: number;
      statusLabel: string;
      orderNumber: string;
    }> = [];
    for (const ord of activeOrders) {
      if (ord.table_id !== selectedTableId) continue;
      const statusLabel = formatOrderStatusLabel(ord.status);
      for (const it of ord.items || []) {
        rows.push({
          key: `${ord.id}-${it.id}`,
          name: it.item_name,
          quantity: it.quantity,
          statusLabel,
          orderNumber: ord.order_number,
        });
      }
    }
    return rows;
  }, [activeOrders, selectedTableId]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedCategoryId && item.category_id !== selectedCategoryId) return false;
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, selectedCategoryId, search]);

  const cartSummary = useMemo(() => {
    let count = 0;
    let totalPaise = 0;
    for (const item of items) {
      const qty = cart[item.id] || 0;
      if (qty > 0) {
        count += qty;
        totalPaise += qty * item.base_price_paise;
      }
    }
    return { count, totalPaise };
  }, [cart, items]);

  function adjustQty(itemId: string, delta: number) {
    setCart((prev) => {
      const next = Math.max(0, (prev[itemId] || 0) + delta);
      if (next === 0) {
        const copy = { ...prev };
        delete copy[itemId];
        return copy;
      }
      return { ...prev, [itemId]: next };
    });
    setIdempotencyKey(generateIdempotencyKey());
  }

  async function handleSubmit() {
    if (!selectedTableId) {
      setBanner({ type: 'err', text: 'Select a table first.' });
      return;
    }
    const selectedItems = items
      .filter((i) => (cart[i.id] || 0) > 0)
      .map((i) => ({
        menu_item_id: i.id,
        item_name: i.name,
        quantity: cart[i.id],
        unit_price_paise: i.base_price_paise,
      }));
    if (selectedItems.length === 0) return;

    const table = orderableTables.find((t) => t.id === selectedTableId);
    if (!table) {
      setBanner({ type: 'err', text: 'Table is no longer available for ordering.' });
      return;
    }
    const activeSessionId =
      table.current_seating_session_id ??
      activeOrders.find((o) => o.table_id === selectedTableId)?.seating_session_id ??
      undefined;
    setSubmitting(true);
    setBanner(null);
    try {
      const created = await createDineInOrder({
        order_type: 'dine_in',
        table_id: selectedTableId,
        seating_session_id: activeSessionId,
        idempotency_key: idempotencyKey,
        items: selectedItems,
        notes: orderNote.trim() || undefined,
      });
      setCart({});
      setOrderNote('');
      setIdempotencyKey(generateIdempotencyKey());
      setBanner({
        type: 'ok',
        text: `Order #${created.order_number} sent for Table ${table.table_number}`,
      });
      void refreshTablesAndOrders();
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Order submission failed',
      });
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.ink} />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.controls}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
        >
          {orderableTables.length === 0 ? (
            <Text style={styles.noTablesText}>
              No claimed or available tables to order for.
            </Text>
          ) : (
            orderableTables.map((t) => {
              const active = t.id === selectedTableId;
              return (
                <Pressable
                  key={t.id}
                  onPress={() => setSelectedTableId(t.id)}
                  style={({ pressed }) => [
                    styles.chip,
                    active && styles.chipActive,
                    pressed && shared.pressed,
                  ]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    T{t.table_number}
                  </Text>
                </Pressable>
              );
            })
          )}
        </ScrollView>

        {selectedTable && selectedTableDishes.length > 0 ? (
          <View style={styles.activeDishesCard}>
            <Pressable
              onPress={() => setShowActiveDishes((v) => !v)}
              style={styles.activeDishesHeader}
            >
              <Text style={styles.activeDishesTitle}>
                Active Dishes · T{selectedTable.table_number} ({selectedTableDishes.length})
              </Text>
              <Text style={styles.activeDishesToggle}>
                {showActiveDishes ? 'Hide' : 'Show'}
              </Text>
            </Pressable>
            {showActiveDishes ? (
              <View style={styles.activeDishesList}>
                {selectedTableDishes.map((d) => (
                  <View key={d.key} style={styles.activeDishRow}>
                    <Text style={styles.activeDishName} numberOfLines={1}>
                      {d.quantity}× {d.name}
                    </Text>
                    <Text
                      style={[
                        styles.activeDishStatus,
                        d.statusLabel === 'Ready' && { color: colors.success },
                        d.statusLabel === 'Started' && { color: colors.warn },
                      ]}
                    >
                      {d.statusLabel}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        <View style={styles.searchWrap}>
          <Ionicons name="search-outline" size={18} color={colors.muted} />
          <TextInput
            style={styles.searchInput}
            value={search}
            onChangeText={setSearch}
            placeholder="Search menu items..."
            placeholderTextColor={colors.muted}
            returnKeyType="search"
          />
        </View>

        {categories.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            <Pressable
              onPress={() => setSelectedCategoryId(null)}
              style={({ pressed }) => [
                styles.catChip,
                selectedCategoryId === null && styles.catChipActive,
                pressed && shared.pressed,
              ]}
            >
              <Text
                style={[
                  styles.catText,
                  selectedCategoryId === null && styles.catTextActive,
                ]}
              >
                All
              </Text>
            </Pressable>
            {categories.map((c) => {
              const active = c.id === selectedCategoryId;
              return (
                <Pressable
                  key={c.id}
                  onPress={() => setSelectedCategoryId(c.id)}
                  style={({ pressed }) => [
                    styles.catChip,
                    active && styles.catChipActive,
                    pressed && shared.pressed,
                  ]}
                >
                  <Text style={[styles.catText, active && styles.catTextActive]}>
                    {c.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        {banner ? (
          <View
            style={[
              styles.banner,
              banner.type === 'ok' ? styles.bannerOk : styles.bannerErr,
            ]}
          >
            <Text
              style={[
                styles.bannerText,
                { color: banner.type === 'ok' ? colors.success : colors.urgent },
              ]}
            >
              {banner.text}
            </Text>
          </View>
        ) : null}
      </View>

      <FlatList
        data={filteredItems}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.menuList}
        renderItem={({ item }) => {
          const qty = cart[item.id] || 0;
          return (
            <View style={[shared.card, styles.menuCard]}>
              <View style={styles.menuInfo}>
                <View style={styles.nameRow}>
                  <View
                    style={[
                      styles.vegDot,
                      { borderColor: item.is_veg ? colors.success : colors.urgent },
                    ]}
                  >
                    <View
                      style={[
                        styles.vegInner,
                        { backgroundColor: item.is_veg ? colors.success : colors.urgent },
                      ]}
                    />
                  </View>
                  <Text style={styles.menuName} numberOfLines={1}>
                    {item.name}
                  </Text>
                </View>
                <Text style={[styles.menuPrice, shared.tabular]}>
                  {formatPaise(item.base_price_paise)}
                </Text>
              </View>

              <View style={styles.stepper}>
                {qty > 0 ? (
                  <>
                    <Pressable
                      onPress={() => adjustQty(item.id, -1)}
                      style={({ pressed }) => [styles.stepBtn, pressed && shared.pressed]}
                    >
                      <Text style={styles.stepBtnText}>−</Text>
                    </Pressable>
                    <Text style={[styles.qtyText, shared.tabular]}>{qty}</Text>
                  </>
                ) : null}
                <Pressable
                  onPress={() => adjustQty(item.id, 1)}
                  style={({ pressed }) => [
                    styles.stepBtn,
                    styles.stepAddBtn,
                    pressed && shared.pressed,
                  ]}
                >
                  <Text style={[styles.stepBtnText, { color: '#FFFFFF' }]}>+</Text>
                </Pressable>
              </View>
            </View>
          );
        }}
      />

      {cartSummary.count > 0 ? (
        <CartBarAnimated
          orderNote={orderNote}
          setOrderNote={setOrderNote}
          submitting={submitting}
          onSubmit={() => void handleSubmit()}
          count={cartSummary.count}
          totalPaise={cartSummary.totalPaise}
          styles={styles}
          shared={shared}
          mutedColor={colors.muted}
        />
      ) : null}
    </View>
  );
}

function CartBarAnimated({
  orderNote,
  setOrderNote,
  submitting,
  onSubmit,
  count,
  totalPaise,
  styles,
  shared,
  mutedColor,
}: {
  orderNote: string;
  setOrderNote: (v: string) => void;
  submitting: boolean;
  onSubmit: () => void;
  count: number;
  totalPaise: number;
  styles: ReturnType<typeof createStyles>;
  shared: ReturnType<typeof useTheme>['shared'];
  mutedColor: string;
}) {
  const slideY = useRef(new Animated.Value(24)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.spring(slideY, {
        toValue: 0,
        tension: 240,
        friction: 22,
        useNativeDriver: true,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: 160,
        useNativeDriver: true,
      }),
    ]).start();
  }, [slideY, opacity]);

  return (
    <Animated.View
      style={[
        styles.cartBar,
        { opacity, transform: [{ translateY: slideY }] },
      ]}
    >
      <TextInput
        style={[shared.input, styles.noteInput]}
        value={orderNote}
        onChangeText={setOrderNote}
        placeholder="Cooking note (e.g. less spicy, no onion)"
        placeholderTextColor={mutedColor}
      />
      <Pressable
        disabled={submitting}
        onPress={onSubmit}
        style={({ pressed }) => [
          shared.primaryBtn,
          styles.submitBtn,
          pressed && shared.pressed,
          submitting && { opacity: 0.6 },
        ]}
      >
        <Text style={shared.primaryBtnText}>
          {submitting
            ? 'Sending...'
            : `Send Order (${count}) · ${formatPaise(totalPaise)}`}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
    controls: { padding: 16, paddingBottom: 8, gap: 10 },
    chipRow: { gap: 8, alignItems: 'center' },
    noTablesText: { fontSize: 13, color: colors.muted, paddingVertical: 10 },
    chip: {
      minHeight: 44,
      paddingHorizontal: 14,
      borderRadius: 10,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    chipText: { fontSize: 14, fontWeight: '700', color: colors.ink },
    chipTextActive: { color: '#FFFFFF' },
    activeDishesCard: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
      paddingHorizontal: 12,
      paddingVertical: 8,
      gap: 6,
    },
    activeDishesHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    activeDishesTitle: { fontSize: 12, fontWeight: '700', color: colors.ink },
    activeDishesToggle: { fontSize: 12, fontWeight: '700', color: colors.primary },
    activeDishesList: { gap: 4 },
    activeDishRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    activeDishName: { fontSize: 12, color: colors.ink, flex: 1 },
    activeDishStatus: { fontSize: 11, fontWeight: '700', color: colors.muted },
    searchWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.inputBg,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      paddingHorizontal: 12,
      minHeight: 46,
    },
    searchInput: {
      flex: 1,
      fontSize: 15,
      color: colors.ink,
      paddingVertical: 10,
    },
    catChip: {
      minHeight: 36,
      paddingHorizontal: 12,
      borderRadius: 18,
      backgroundColor: colors.chipBg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    catChipActive: { backgroundColor: colors.accent },
    catText: { fontSize: 13, fontWeight: '600', color: colors.ink },
    catTextActive: { color: '#121212', fontWeight: '700' },
    banner: { borderRadius: 10, padding: 10, borderWidth: 1 },
    bannerOk: { backgroundColor: colors.successBg, borderColor: colors.success },
    bannerErr: { backgroundColor: colors.urgentBg, borderColor: colors.urgentBorder },
    bannerText: { fontSize: 13, fontWeight: '600' },
    menuList: { padding: 16, paddingTop: 6, gap: 10 },
    menuCard: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      paddingVertical: 12,
    },
    menuInfo: { flex: 1, gap: 4 },
    nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    vegDot: {
      width: 14,
      height: 14,
      borderWidth: 1.5,
      borderRadius: 3,
      alignItems: 'center',
      justifyContent: 'center',
    },
    vegInner: { width: 7, height: 7, borderRadius: 3.5 },
    menuName: { fontSize: 16, fontWeight: '600', color: colors.ink, flex: 1 },
    menuPrice: { fontSize: 14, fontWeight: '700', color: colors.muted },
    stepper: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    stepBtn: {
      width: 44,
      height: 44,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.bg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stepAddBtn: { backgroundColor: colors.primary, borderColor: colors.primary },
    stepBtnText: { fontSize: 20, fontWeight: '600', color: colors.ink },
    qtyText: { fontSize: 16, fontWeight: '700', color: colors.ink, minWidth: 22, textAlign: 'center' },
    cartBar: {
      backgroundColor: colors.card,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      padding: 12,
      gap: 8,
    },
    noteInput: { minHeight: 44, paddingVertical: 8 },
    submitBtn: { backgroundColor: colors.primary },
  });
